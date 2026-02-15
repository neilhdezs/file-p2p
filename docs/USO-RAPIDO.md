# Guía de Uso Rápido

Esta guía te permite probar el sistema completo en pocos minutos.

## 🌐 Puertos del Sistema

| Servicio | Puerto | URL |
|----------|--------|-----|
| Frontend (Nginx) | 5080 | http://192.168.1.24:5080 |
| Backend (Signaling) | 5100 | ws://192.168.1.24:5100/ws/signaling |
| STUN/TURN (Coturn) | 5478 | turn:192.168.1.24:5478 |
| Docker Registry | 5050 | http://192.168.1.24:5050 |
| Relay Ports | 5200-5250 | UDP |

---

## 🚀 Opción 1: Despliegue con Gitea Actions (Recomendado)

Este es el flujo normal: haces push a Gitea y el pipeline hace todo automáticamente.

### Requisitos Previos

1. **Gitea funcionando** en `192.168.1.24:3000` con Actions habilitado
2. **Runner de Gitea** registrado y corriendo
3. **Secret** `DEPLOY_SSH_KEY` configurado en el repositorio

### Pasos

```bash
# 1. Desde tu máquina de desarrollo, añade el remote de Gitea
git remote add gitea http://192.168.1.24:3000/tu-usuario/file-p2p.git

# 2. Push al repositorio
git add .
git commit -m "Deploy inicial"
git push gitea main

# 3. Ve a Gitea > tu repo > Actions
#    Verás el pipeline ejecutándose automáticamente

# 4. Cuando termine (~3-5 minutos), accede a:
#    Frontend: http://192.168.1.24:5080
#    Health:   http://192.168.1.24:5100/health
```

### ¿Qué hace el Pipeline?

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         PIPELINE AUTOMÁTICO                                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  git push                                                                   │
│      │                                                                      │
│      ▼                                                                      │
│  ┌─────────────────┐                                                       │
│  │   JOB: build    │  Compila el proyecto Java con Maven                   │
│  │   (runner)      │  Genera signaling-server-1.0.0.jar                    │
│  └────────┬────────┘                                                       │
│           │                                                                 │
│           ▼                                                                 │
│  ┌─────────────────┐                                                       │
│  │   JOB: docker   │  Construye imagen Docker                              │
│  │   (runner)      │  Push a registry 192.168.1.24:5050                    │
│  └────────┬────────┘                                                       │
│           │                                                                 │
│           ▼                                                                 │
│  ┌─────────────────┐                                                       │
│  │   JOB: deploy   │  Conecta por SSH al servidor                          │
│  │   (runner)      │  docker-compose up -d                                 │
│  └────────┬────────┘                                                       │
│           │                                                                 │
│           ▼                                                                 │
│  ┌─────────────────┐                                                       │
│  │   SERVICIOS     │  Frontend: :5080, Backend: :5100, TURN: :5478         │
│  │   (servidor)    │  ¡Listo para usar!                                    │
│  └─────────────────┘                                                       │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 🧪 Opción 2: Desarrollo Local

Para probar en tu máquina antes de hacer deploy.

### Requisitos
- Java 25 instalado
- Maven 3.9+

### Pasos

```bash
# 1. Compilar
mvn clean compile

# 2. Ejecutar servidor (escuchará en localhost:5100)
mvn exec:java -Dexec.mainClass="com.p2p.App" -Dserver.port=5100

# 3. En otra terminal, servir el frontend
cd frontend
python3 -m http.server 5080

# 4. Abrir en navegador
#    http://localhost:5080
```

### Probar Conexión P2P

1. Abre `http://localhost:5080` en **dos pestañas**
2. En ambas pestañas, introduce el mismo Room ID: `test-123`
3. Click "Connect" en ambas
4. Deberías ver "Peer joined" en los logs
5. Selecciona un archivo y envíalo

---

## 🐳 Opción 3: Docker Compose Local

Para simular el entorno de producción en tu máquina.

### Requisitos
- Docker y Docker Compose instalados

### Pasos

```bash
# 1. Construir imagen
docker build -t p2p-signaling:latest .

# 2. Arrancar servicios (usa docker-compose.yml de desarrollo)
docker-compose up -d

# 3. Ver logs
docker-compose logs -f signaling

# 4. Acceder
#    http://localhost:5080
```

---

## 📡 Verificar que Todo Funciona

### 1. Health Check del Backend

```bash
curl http://192.168.1.24:5100/health
# Respuesta esperada: OK
```

### 2. Estadísticas del Servidor

```bash
curl http://192.168.1.24:5100/stats
# Respuesta esperada:
# {
#     "rooms": 0,
#     "activeSessions": 0,
#     "maxPeersPerRoom": 2,
#     "uptimeMs": 12345
# }
```

### 3. Probar WebSocket

```bash
# Instalar websocat si no lo tienes
# Arch: pacman -S websocat
# Ubuntu: snap install websocat

# Conectar al servidor
websocat ws://192.168.1.24:5100/ws/signaling

# Escribir mensaje (y presionar Enter)
{"type":"JOIN","roomId":"test"}

# Deberías quedarte conectado sin errores
# Ctrl+C para salir
```

### 4. Verificar Frontend

```bash
curl -I http://192.168.1.24:5080/
# Deberías ver: HTTP/1.1 200 OK
```

### 5. Verificar Registry Docker

```bash
curl http://192.168.1.24:5050/v2/_catalog
# Respuesta esperada: {"repositories":["p2p-signaling"]}
```

---

## 🎯 Flujo de Transferencia de Archivos

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    FLUJO COMPLETO DE TRANSFERENCIA                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  1. CONEXIÓN INICIAL                                                        │
│     Usuario A abre http://192.168.1.24:5080                                 │
│     Usuario B abre http://192.168.1.24:5080                                 │
│     Ambos introducen el mismo Room ID: "mi-sala"                            │
│                                                                             │
│  2. SEÑALIZACIÓN (Automático via WebSocket :5100)                           │
│     A: JOIN "mi-sala" → Servidor                                            │
│     B: JOIN "mi-sala" → Servidor                                            │
│     Servidor → A: PEER_JOINED                                               │
│     A: OFFER → Servidor → B                                                 │
│     B: ANSWER → Servidor → A                                                │
│     A↔B: CANDIDATE (usando STUN/TURN :5478)                                 │
│                                                                             │
│  3. CONEXIÓN P2P ESTABLECIDA                                                │
│     DataChannel abierto entre A y B                                         │
│     Ya NO necesitan el servidor de señalización                             │
│                                                                             │
│  4. TRANSFERENCIA DE ARCHIVO                                                │
│     A selecciona archivo → A envía chunks de 64KB → B recibe                │
│     B reconstruye el archivo y ofrece descarga                              │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## ❓ Problemas Comunes

### "WebSocket connection failed"

1. Verifica que el backend está corriendo:
   ```bash
   curl http://192.168.1.24:5100/health
   ```
2. Verifica que el puerto 5100 está abierto en el firewall
3. Revisa los logs del contenedor:
   ```bash
   docker logs p2p-signaling
   ```

### "Los peers no se conectan entre sí"

1. Abre la consola del navegador (F12) y busca errores ICE
2. Verifica que ambos peers usan el mismo Room ID (case-sensitive)
3. Si están en redes diferentes, verifica que Coturn funciona:
   ```bash
   docker logs p2p-coturn
   ```

### "El pipeline falla en Gitea"

1. Ve a Gitea > tu repo > Actions > click en el workflow fallido
2. Revisa el log del step que falló
3. Verifica que el runner está corriendo:
   ```bash
   # En el servidor
   systemctl status gitea-runner
   ```

### "El archivo no se transfiere"

1. Verifica que el DataChannel está abierto (consola del navegador)
2. Para archivos grandes, espera - el progreso se muestra en la UI
3. Si el navegador se congela, puede ser memoria insuficiente

---

## 🔧 Comandos Útiles

```bash
# Ver estado de los contenedores
docker ps

# Ver logs de un servicio
docker logs -f p2p-signaling
docker logs -f p2p-frontend
docker logs -f p2p-coturn

# Reiniciar servicios
docker-compose -f docker-compose.prod.yml restart

# Parar todo
docker-compose -f docker-compose.prod.yml down

# Limpiar imágenes antiguas
docker image prune -f
```

