# Guía de Configuración del Servidor de Producción

> Esta guía te ayudará a configurar el servidor `192.168.1.24` para despliegue automático con Gitea Actions.

## 📋 Índice

1. [Arquitectura](#arquitectura)
2. [Requisitos del Servidor](#requisitos-del-servidor)
3. [Configurar Gitea Actions](#configurar-gitea-actions)
4. [Configurar Docker Registry](#configurar-docker-registry)
5. [Configurar SSH para Deploy](#configurar-ssh-para-deploy)
6. [Primera Ejecución](#primera-ejecución)
7. [Verificación](#verificación)

---

## Arquitectura

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    SERVIDOR 192.168.1.24                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌───────────────────────────────────────────────────────────────────┐    │
│   │                          GITEA                                     │    │
│   │                        (puerto 3000)                               │    │
│   │                                                                    │    │
│   │   Repositorio ──────► Actions ──────► Runner ──────► Deploy       │    │
│   │                                          │                         │    │
│   └──────────────────────────────────────────┼─────────────────────────┘    │
│                                              │                              │
│                                              ▼                              │
│   ┌───────────────────────────────────────────────────────────────────┐    │
│   │                     DOCKER COMPOSE                                 │    │
│   │                                                                    │    │
│   │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐│    │
│   │  │  Frontend   │  │  Signaling  │  │   Coturn    │  │ Registry  ││    │
│   │  │   :5080     │  │   :5100     │  │   :5478     │  │  :5050    ││    │
│   │  └─────────────┘  └─────────────┘  └─────────────┘  └───────────┘│    │
│   │                                                                    │    │
│   └───────────────────────────────────────────────────────────────────┘    │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### ¿Cómo funciona?

1. **Haces push** a tu repositorio en Gitea
2. **Gitea Actions** detecta el push y activa el workflow
3. **El Runner** (que corre en el servidor) ejecuta los jobs:
   - Compila el código Java
   - Construye la imagen Docker
   - Sube la imagen al registry local
   - Ejecuta `docker-compose up -d`
4. **Los servicios** arrancan automáticamente

**No necesitas instalar Java, Maven, ni nada en el servidor.** Todo se ejecuta dentro de contenedores Docker que gestiona el Runner.

---

## Requisitos del Servidor

El servidor necesita tener instalado:

- **Docker** y **Docker Compose**
- **Gitea** con Actions habilitado (ya lo tienes)
- **Un Runner de Gitea Actions** registrado

### Verificar Docker

```bash
# Comprobar que Docker está instalado y funcionando
docker --version
docker compose version

# Si no está instalado, instálalo según tu distribución
```

---

## Configurar Gitea Actions

### 1. Habilitar Actions en Gitea

Edita el archivo de configuración de Gitea (`/etc/gitea/app.ini` o similar):

```ini
[actions]
ENABLED = true
```

Reinicia Gitea:

```bash
docker restart gitea
# o si usas systemd:
systemctl restart gitea
```

### 2. Instalar el Runner

El Runner es el proceso que ejecuta los workflows. Necesitas instalarlo en el servidor.

```bash
# Crear directorio
sudo mkdir -p /opt/gitea-runner
cd /opt/gitea-runner

# Descargar act_runner (ajusta la versión si hay una más nueva)
# https://gitea.com/gitea/act_runner/releases
wget https://gitea.com/gitea/act_runner/releases/download/v0.2.6/act_runner-0.2.6-linux-amd64
chmod +x act_runner-0.2.6-linux-amd64
ln -sf act_runner-0.2.6-linux-amd64 act_runner
```

### 3. Registrar el Runner

1. Ve a Gitea → Tu repositorio → **Settings** → **Actions** → **Runners**
2. Click en **"Create new Runner"**
3. Copia el **token de registro**

```bash
cd /opt/gitea-runner

# Registrar el runner (sustituye TU_TOKEN por el token copiado)
./act_runner register \
  --instance http://192.168.1.24:3000 \
  --token TU_TOKEN_AQUI \
  --name "runner-local" \
  --labels "ubuntu-latest:docker://node:20-bookworm,ubuntu-22.04:docker://node:20-bookworm"
```

### 4. Crear servicio systemd

Para que el runner arranque automáticamente:

```bash
sudo tee /etc/systemd/system/gitea-runner.service << 'EOF'
[Unit]
Description=Gitea Actions Runner
After=network.target docker.service
Requires=docker.service

[Service]
Type=simple
User=root
WorkingDirectory=/opt/gitea-runner
ExecStart=/opt/gitea-runner/act_runner daemon
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

# Habilitar e iniciar
sudo systemctl daemon-reload
sudo systemctl enable gitea-runner
sudo systemctl start gitea-runner

# Verificar
sudo systemctl status gitea-runner
```

### 5. Verificar que el Runner está conectado

En Gitea → Settings → Actions → Runners, deberías ver tu runner con estado **"Idle"** (verde).

---

## Configurar Docker Registry

El registry almacena las imágenes Docker que construye el pipeline.

### 1. Configurar Docker para registry inseguro

Como usamos HTTP (no HTTPS) en la red local, Docker necesita permitir el registry "inseguro":

```bash
# Editar configuración de Docker
sudo tee /etc/docker/daemon.json << 'EOF'
{
    "insecure-registries": ["192.168.1.24:5050"],
    "log-driver": "json-file",
    "log-opts": {
        "max-size": "10m",
        "max-file": "3"
    }
}
EOF

# Reiniciar Docker
sudo systemctl restart docker
```

### 2. Crear directorio para datos

```bash
sudo mkdir -p /opt/p2p-signaling
```

No necesitas configurar un registry externo. El pipeline construye la imagen directamente en el servidor.

---

## Configurar SSH para Deploy

El pipeline necesita conectarse por SSH al servidor para ejecutar `docker-compose`.

### 1. Generar clave SSH dedicada

En tu **máquina de desarrollo** (no en el servidor):

```bash
# Generar clave SSH
ssh-keygen -t ed25519 -f ~/.ssh/gitea_deploy -N "" -C "gitea-deploy"

# Copiar clave pública al servidor
ssh-copy-id -i ~/.ssh/gitea_deploy.pub root@192.168.1.24

# Probar que funciona
ssh -i ~/.ssh/gitea_deploy root@192.168.1.24 "echo 'SSH OK'"
```

### 2. Añadir secreto en Gitea

1. Ve a tu repositorio → **Settings** → **Secrets and Variables** → **Actions**
2. Click **"New Secret"**
3. Nombre: `DEPLOY_SSH_KEY`
4. Valor: Copia el contenido de `~/.ssh/gitea_deploy` (la clave **PRIVADA**)

```bash
# Ver contenido de la clave privada
cat ~/.ssh/gitea_deploy
```

⚠️ **Copia TODO**, incluyendo las líneas `-----BEGIN...` y `-----END...`

---

## Primera Ejecución

### 1. Arrancar el registry manualmente (solo la primera vez)

Como el pipeline necesita subir la imagen al registry, y el registry viene del docker-compose, tenemos un chicken-egg problem. Solución:

```bash
# En el servidor, arrancar solo el registry
docker run -d \
  --name p2p-registry \
  --restart always \
  -p 5050:5000 \
  -v /opt/docker-registry:/var/lib/registry \
  registry:2

# Verificar
curl http://192.168.1.24:5050/v2/_catalog
# Debe responder: {"repositories":[]}
```

### 2. Push del código

Desde tu máquina de desarrollo:

```bash
# Añadir remote de Gitea (si no lo tienes)
git remote add gitea http://192.168.1.24:3000/tu-usuario/file-p2p.git

# Push
git add .
git commit -m "Deploy inicial"
git push gitea main
```

### 3. Observar el pipeline

Ve a Gitea → Tu repositorio → **Actions** y verás el pipeline ejecutándose.

---

## Verificación

### Verificar servicios

```bash
# Ver contenedores corriendo
docker ps

# Deberías ver:
# - p2p-signaling
# - p2p-frontend
# - p2p-coturn
# - p2p-registry
```

### Verificar endpoints

```bash
# Backend health
curl http://192.168.1.24:5100/health
# Respuesta: OK

# Backend stats
curl http://192.168.1.24:5100/stats
# Respuesta: JSON con estadísticas

# Frontend
curl -I http://192.168.1.24:5080/
# Respuesta: HTTP/1.1 200 OK

# Registry
curl http://192.168.1.24:5050/v2/_catalog
# Respuesta: {"repositories":["p2p-signaling"]}
```

### Probar la aplicación

1. Abre http://192.168.1.24:5080 en dos navegadores/pestañas
2. Introduce el mismo Room ID en ambos
3. Conecta
4. Transfiere un archivo

---

## Solución de Problemas

### El pipeline falla en "Build Docker"

```bash
# Ver logs del runner
journalctl -u gitea-runner -f

# Verificar que Docker funciona
docker info
```

### El pipeline falla en "Deploy"

```bash
# Verificar SSH
ssh -i ~/.ssh/gitea_deploy root@192.168.1.24 "docker ps"

# Si falla, revisar authorized_keys en el servidor
cat ~/.ssh/authorized_keys
```

### Los contenedores no arrancan

```bash
# Ver logs de un contenedor específico
docker logs p2p-signaling
docker logs p2p-frontend
docker logs p2p-coturn

# Ver estado detallado
docker inspect p2p-signaling
```

### El registry no acepta imágenes

```bash
# Verificar que Docker confía en el registry
docker info | grep -A5 "Insecure Registries"
# Debe mostrar: 192.168.1.24:5050

# Si no, editar /etc/docker/daemon.json y reiniciar Docker
```

