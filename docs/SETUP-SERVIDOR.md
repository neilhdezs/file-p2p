# Guía de Configuración del Servidor

> Configuración del servidor `192.168.1.24` para despliegue automático con Gitea Actions.

## 📋 Requisitos

El servidor necesita:
- **Docker** y **Docker Compose** instalados
- **Gitea** con Actions habilitado (ya lo tienes)
- **Runner de Gitea Actions** registrado

---

## 1. Verificar Docker

```bash
docker --version
docker compose version
```

Si no está instalado:
```bash
curl -fsSL https://get.docker.com | sh
```

---

## 2. Instalar Runner de Gitea

El Runner ejecuta los workflows. Sin él, el pipeline no funciona.

### Descargar

```bash
mkdir -p /opt/gitea-runner
cd /opt/gitea-runner

# Descargar (ajusta versión si hay una más nueva)
wget https://gitea.com/gitea/act_runner/releases/download/v0.2.6/act_runner-0.2.6-linux-amd64
chmod +x act_runner-0.2.6-linux-amd64
ln -sf act_runner-0.2.6-linux-amd64 act_runner
```

### Registrar

1. Ve a Gitea → Tu repo → **Settings** → **Actions** → **Runners**
2. Click **"Create new Runner"**
3. Copia el **token**

```bash
./act_runner register \
  --instance http://192.168.1.24:3000 \
  --token TU_TOKEN \
  --name "runner-local" \
  --labels "ubuntu-latest:docker://node:20-bookworm"
```

### Crear servicio systemd

```bash
cat > /etc/systemd/system/gitea-runner.service << 'EOF'
[Unit]
Description=Gitea Actions Runner
After=docker.service
Requires=docker.service

[Service]
Type=simple
User=root
WorkingDirectory=/opt/gitea-runner
ExecStart=/opt/gitea-runner/act_runner daemon
Restart=always

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable gitea-runner
systemctl start gitea-runner
```

### Verificar

En Gitea → Settings → Actions → Runners, debe aparecer con estado **"Idle"** (verde).

---

## 3. Configurar SSH

El pipeline se conecta por SSH al servidor para ejecutar comandos.

### En tu máquina de desarrollo

```bash
# Generar clave (si no tienes)
ssh-keygen -t ed25519 -f ~/.ssh/gitea_deploy -N ""

# Copiar al servidor
ssh-copy-id -i ~/.ssh/gitea_deploy.pub root@192.168.1.24

# Probar
ssh -i ~/.ssh/gitea_deploy root@192.168.1.24 "echo OK"
```

### Añadir secret en Gitea

1. Ve a tu repo → **Settings** → **Actions** → **Secrets**
2. Click **"New Secret"**
3. Nombre: `DEPLOY_SSH_KEY`
4. Valor: contenido de `~/.ssh/gitea_deploy` (la clave **privada**)

```bash
cat ~/.ssh/gitea_deploy
```

---

## 4. Crear directorio

```bash
mkdir -p /opt/p2p-signaling
```

---

## 5. Push y verificar

```bash
git push gitea main
```

Ve a Gitea → Actions para ver el progreso.

Cuando termine:
- http://192.168.1.24:5080 → Frontend
- http://192.168.1.24:5100/health → Backend

---

## Solución de Problemas

### El runner no aparece en Gitea
```bash
systemctl status gitea-runner
journalctl -u gitea-runner -f
```

### SSH no funciona
```bash
# Verificar permisos
chmod 700 ~/.ssh
chmod 600 ~/.ssh/authorized_keys
```

### Docker no arranca los contenedores
```bash
docker logs p2p-signaling
docker logs p2p-frontend
```

