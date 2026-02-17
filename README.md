# P2P File Transfer - Servidor de Señalización WebRTC
![CI Status](https://img.shields.io/badge/build-passing-brightgreen)


> **Servidor de señalización de ultra-baja latencia** para transferencia de archivos peer-to-peer usando WebRTC.

## 📚 Índice 

1. [Introducción](#-introducción)
2. [Arquitectura del Sistema](#-arquitectura-del-sistema)
3. [Estructura del Proyecto](#-estructura-del-proyecto)
4. [Requisitos](#-requisitos)
5. [Configuración del Servidor](#-configuración-del-servidor)
6. [Uso Rápido](#-uso-rápido)
7. [Desarrollo Local](#-desarrollo-local)
8. [Flujo de CI/CD](#-flujo-de-cicd-con-gitea-actions)
9. [Protocolo de Señalización](#-protocolo-de-señalización)
10. [Solución de Problemas](#-solución-de-problemas)

---

## 🎯 Introducción

### ¿Qué es este proyecto?

Este proyecto implementa un **servidor de señalización para WebRTC** que permite a dos navegadores web intercambiar archivos de forma directa (peer-to-peer), sin que los archivos pasen por un servidor central.

### ¿Cómo funciona WebRTC?

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         FLUJO DE CONEXIÓN WebRTC                            │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   1. SEÑALIZACIÓN (Este servidor)                                           │
│                                                                             │
│   ┌──────────┐        WebSocket         ┌──────────────────┐               │
│   │  Peer A  │◄────────────────────────►│ Signaling Server │               │
│   └────┬─────┘                          └────────┬─────────┘               │
│        │                                         │                          │
│        │  1. JOIN "sala-123"                     │                          │
│        │─────────────────────────────────────────►                          │
│        │                                         │  2. JOIN "sala-123"      │
│        │                                         ◄─────────────────────────│
│        │                                         │             ┌──────────┐│
│        │  3. PEER_JOINED                         │             │  Peer B  ││
│        │◄─────────────────────────────────────────             └────┬─────┘│
│        │  4. OFFER → 5. ANSWER → 6. ICE Candidates                │      │
│        │◄──────────────────────────────────────────────────────────►│      │
│                                                                             │
│   2. CONEXIÓN DIRECTA (Después de señalización)                             │
│                                                                             │
│   ┌──────────┐         RTCDataChannel           ┌──────────┐               │
│   │  Peer A  │◄────────────────────────────────►│  Peer B  │               │
│   └──────────┘        (P2P directo)             └──────────┘               │
│                                                                             │
│   Los archivos viajan directamente entre peers,                             │
│   SIN pasar por ningún servidor.                                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Términos Clave

| Término | Descripción |
|---------|-------------|
| **WebRTC** | Web Real-Time Communication. API del navegador para comunicación P2P. |
| **Signaling** | Proceso de intercambio de información necesaria para establecer conexión P2P. |
| **SDP** | Session Description Protocol. Describe las capacidades multimedia del peer. |
| **ICE** | Interactive Connectivity Establishment. Protocolo para encontrar la mejor ruta de conexión. |
| **STUN** | Server que ayuda a descubrir la IP pública del peer. |
| **TURN** | Server que actúa como relay cuando la conexión directa no es posible. |

---

## 🏗 Arquitectura del Sistema

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    SERVIDOR DE PRODUCCIÓN (192.168.1.24)                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌─────────────┐   ┌──────────────────┐   ┌───────────────────┐          │
│   │    NGINX    │   │    SIGNALING     │   │      COTURN       │          │
│   │   :5080     │──►│    :5100         │   │   :5478           │          │
│   │  Frontend   │   │  Java 25         │   │  NAT Traversal    │          │
│   │  estático   │   │  Virtual Threads │   │                   │          │
│   └─────────────┘   └──────────────────┘   └───────────────────┘          │
│                                                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │   GITEA + RUNNER — Pipeline copia archivos y ejecuta docker compose │  │
│   └─────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

| Componente | Tecnología | Propósito |
|------------|------------|-----------|
| **Backend** | Java 25 + Helidon 4 | Servidor de señalización WebSocket |
| **Frontend** | Vanilla JS | Cliente WebRTC |
| **Proxy** | Nginx | Servir frontend + proxy WebSocket |
| **STUN/TURN** | Coturn | NAT traversal |
| **CI/CD** | Gitea Actions | Automatización de despliegue |

---

## 📁 Estructura del Proyecto

```
file-p2p/
├── back/                               ← Backend Java
│   ├── Dockerfile                      ← Multi-stage Docker build
│   ├── pom.xml                         ← Dependencias Maven
│   ├── src/main/java/com/p2p/         ← Código fuente
│   │   ├── App.java                    ← Entry point
│   │   ├── api/RoomApi.java            ← REST API (rooms, stats, health)
│   │   ├── model/                      ← DTOs y enums
│   │   ├── room/RoomManager.java       ← Lógica de salas
│   │   ├── security/SecurityUtils.java ← Validación de inputs
│   │   ├── sse/SseBroadcaster.java     ← Server-Sent Events
│   │   └── ws/SignalingListener.java   ← WebSocket handler
│   ├── src/main/resources/             ← Configuración
│   └── test/                           ← Tests del protocolo
│
├── front/                              ← Frontend
│   ├── index.html                      ← Dashboard
│   ├── room.html                       ← Sala de transferencia
│   ├── js/
│   │   ├── signaling.js                ← Config, API client, P2P
│   │   ├── dashboard.js                ← SSE, rendering, modals
│   │   └── room-app.js                 ← WebSocket, archivos, UI
│   └── styles/
│       ├── variables.css               ← Design tokens
│       ├── reset.css                    ← Reset y fuentes
│       ├── layout.css                  ← Contenedores
│       └── components/                 ← Un archivo por componente
│           ├── button.css
│           ├── modal.css
│           ├── form.css
│           ├── header.css
│           ├── badge.css
│           ├── room-card.css
│           ├── drop-zone.css
│           ├── progress-bar.css
│           ├── file-item.css
│           ├── search-box.css
│           ├── status-card.css
│           ├── empty-state.css
│           ├── log.css
│           └── toolbar.css
│
├── infra/                              ← Infraestructura
│   ├── docker-compose.yml              ← Orquestación de servicios
│   ├── nginx/
│   │   ├── nginx.conf                  ← Configuración principal
│   │   └── default.conf                ← Sitio (proxy + frontend)
│   ├── coturn/
│   │   └── turnserver.conf             ← STUN/TURN
│   └── scripts/
│       └── setup-server.sh             ← Script de setup del servidor
│
├── .gitea/workflows/ci.yml             ← Pipeline CI/CD
├── run.sh                              ← Ejecutar localmente
├── .gitignore
└── README.md
```

---

## 📋 Requisitos

### Para Desarrollo (tu máquina local)

- **Java 25** (JDK)
- **Maven 3.9+**
- **Docker** (opcional, para testing local)

### Para Producción (192.168.1.24)

- **Docker** y **Docker Compose**
- **Gitea** con Actions habilitado
- **Runner de Gitea Actions** configurado

---

## ⚙️ Configuración del Servidor

### 1. Verificar Docker

```bash
docker --version
docker compose version

# Si no está instalado:
curl -fsSL https://get.docker.com | sh
```

### 2. Instalar Runner de Gitea

El Runner ejecuta los workflows. Sin él, el pipeline no funciona.

```bash
mkdir -p /opt/gitea-runner && cd /opt/gitea-runner

# Descargar
wget https://gitea.com/gitea/act_runner/releases/download/v0.2.6/act_runner-0.2.6-linux-amd64
chmod +x act_runner-0.2.6-linux-amd64
ln -sf act_runner-0.2.6-linux-amd64 act_runner
```

Registrar:

1. Gitea → Tu repo → **Settings** → **Actions** → **Runners** → **Create new Runner**
2. Copia el **token**

```bash
./act_runner register \
  --instance http://192.168.1.24:3000 \
  --token TU_TOKEN \
  --name "runner-local" \
  --labels "ubuntu-latest:docker://node:20-bookworm"
```

Crear servicio systemd:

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

Verificar: Gitea → Settings → Actions → Runners → debe aparecer en estado **"Idle"** (verde).

### 3. Configurar SSH

El pipeline se conecta por SSH al servidor para ejecutar comandos.

```bash
# Generar clave (si no tienes)
ssh-keygen -t ed25519 -f ~/.ssh/gitea_deploy -N ""

# Copiar al servidor
ssh-copy-id -i ~/.ssh/gitea_deploy.pub nhsserver@192.168.1.24

# Probar
ssh -i ~/.ssh/gitea_deploy nhsserver@192.168.1.24 "echo OK"
```

Añadir secret en Gitea:

1. Repo → **Settings** → **Actions** → **Secrets**
2. **New Secret**: nombre `DEPLOY_SSH_KEY`, valor = contenido de `~/.ssh/gitea_deploy` (clave **privada**)

### 4. Crear directorio de deploy

```bash
ssh nhsserver@192.168.1.24 "mkdir -p /home/nhsserver/p2p-signaling"
```

---

## 🚀 Uso Rápido

### Puertos del Sistema

| Servicio | Puerto | URL |
|----------|--------|-----|
| Frontend (Nginx) | 5080 | http://192.168.1.24:5080 |
| Backend (Signaling) | 5100 | ws://192.168.1.24:5100/ws/signaling |
| STUN/TURN (Coturn) | 5478 | turn:192.168.1.24:5478 |

### Deploy automático

```bash
git add .
git commit -m "Deploy"
git push origin main

# Ve a Gitea > tu repo > Actions para ver el progreso
# Cuando termine (~3-5 min): http://192.168.1.24:5080
```

### Verificar que todo funciona

```bash
curl http://192.168.1.24:5100/health    # → OK
curl http://192.168.1.24:5100/stats     # → JSON con salas activas
curl -I http://192.168.1.24:5080/       # → HTTP 200
```

### Probar transferencia de archivos

1. Abre http://192.168.1.24:5080 en **dos navegadores/pestañas**
2. Introduce el mismo Room ID en ambos
3. Click "Connect" en ambos → deberías ver "Peer joined"
4. Selecciona un archivo en uno y envíalo

---

## 🛠 Desarrollo Local

```bash
# Opción 1: Con Maven (necesitas Java 25)
cd back
mvn clean compile exec:java -Dexec.mainClass="com.p2p.App" -Dserver.port=5100

# En otra terminal, servir el frontend
cd front
python3 -m http.server 5080

# Opción 2: Con el script (desde la raíz)
./run.sh

# Opción 3: Con Docker Compose
cd infra
docker compose up -d --build
docker compose logs -f       # Ver logs
docker compose down           # Parar
```

---

## 🔄 Flujo de CI/CD con Gitea Actions

```
git push main
    │
    ▼
┌─────────────────────────────────────────────┐
│  1. 📥 Checkout código                      │
│  2. 🔑 Configurar SSH                       │
│  3. 📤 Copiar archivos al servidor (tar)    │
│  4. 🐳 docker build -f back/Dockerfile      │
│  5. 🚀 cd infra && docker compose up -d     │
│  6. ✅ Verificar health checks              │
└─────────────────────────────────────────────┘
    │
    ▼
Frontend: http://192.168.1.24:5080
Backend:  ws://192.168.1.24:5100/ws/signaling
```

El archivo `.gitea/workflows/ci.yml` está documentado con comentarios explicando cada step.

---

## 📨 Protocolo de Señalización

### Formato de Mensajes

Todos los mensajes son JSON:

```json
{
    "type": "TIPO_DE_MENSAJE",
    "roomId": "identificador-de-sala",
    "payload": { ... }
}
```

### Tipos de Mensaje

| Tipo | Dirección | Descripción |
|------|-----------|-------------|
| `JOIN` | Cliente → Servidor | Unirse a una sala (max 2 peers) |
| `OFFER` | Cliente → Servidor → Cliente | SDP Offer del caller |
| `ANSWER` | Cliente → Servidor → Cliente | SDP Answer del callee |
| `CANDIDATE` | Cliente → Servidor → Cliente | ICE Candidate |
| `LEAVE` | Cliente → Servidor | Salir de la sala |
| `ERROR` | Servidor → Cliente | Error |
| `PEER_JOINED` | Servidor → Cliente | Notificación: otro peer entró |
| `PEER_LEFT` | Servidor → Cliente | Notificación: otro peer salió |

### Flujo Completo

```
Peer A                          Servidor                          Peer B
  │  JOIN "sala-1"                 │                                │
  │───────────────────────────────►│                                │
  │                                │  JOIN "sala-1"                 │
  │                                │◄───────────────────────────────│
  │  PEER_JOINED                   │                                │
  │◄───────────────────────────────│                                │
  │  OFFER (SDP)                   │  (reenvía tal cual)            │
  │───────────────────────────────►│───────────────────────────────►│
  │                                │  ANSWER (SDP)                  │
  │◄───────────────────────────────│◄───────────────────────────────│
  │  ICE Candidates                │                                │
  │◄──────────────────────────────►│◄──────────────────────────────►│
  │══════════════════════════════════════════════════════════════════│
  │              CONEXIÓN P2P ESTABLECIDA (ya no necesitan servidor)│
```

<details>
<summary>📋 JSON Schema completo del protocolo</summary>

```json
{
    "$schema": "http://json-schema.org/draft-07/schema#",
    "title": "P2P Signaling Protocol",
    "description": "WebRTC Signaling messages for P2P file transfer",
    "definitions": {
        "MessageType": {
            "type": "string",
            "enum": ["JOIN", "OFFER", "ANSWER", "CANDIDATE", "LEAVE", "ERROR", "PEER_JOINED", "PEER_LEFT"]
        },
        "JoinMessage": {
            "type": "object",
            "required": ["type", "roomId"],
            "properties": {
                "type": { "const": "JOIN" },
                "roomId": { "type": "string", "minLength": 1, "maxLength": 64 }
            }
        },
        "OfferMessage": {
            "type": "object",
            "required": ["type", "roomId", "payload"],
            "properties": {
                "type": { "const": "OFFER" },
                "roomId": { "type": "string" },
                "payload": { "type": "object", "required": ["sdp"] }
            }
        },
        "AnswerMessage": {
            "type": "object",
            "required": ["type", "roomId", "payload"],
            "properties": {
                "type": { "const": "ANSWER" },
                "roomId": { "type": "string" },
                "payload": { "type": "object", "required": ["sdp"] }
            }
        },
        "CandidateMessage": {
            "type": "object",
            "required": ["type", "roomId", "payload"],
            "properties": {
                "type": { "const": "CANDIDATE" },
                "roomId": { "type": "string" },
                "payload": { "type": "object", "required": ["candidate"] }
            }
        },
        "LeaveMessage": {
            "type": "object",
            "required": ["type", "roomId"],
            "properties": {
                "type": { "const": "LEAVE" },
                "roomId": { "type": "string" }
            }
        },
        "ErrorResponse": {
            "type": "object",
            "required": ["type", "message"],
            "properties": {
                "type": { "const": "ERROR" },
                "message": { "type": "string" }
            }
        },
        "PeerJoinedNotification": {
            "type": "object",
            "required": ["type", "roomId", "peerId"],
            "properties": {
                "type": { "const": "PEER_JOINED" },
                "roomId": { "type": "string" },
                "peerId": { "type": "string" }
            }
        },
        "PeerLeftNotification": {
            "type": "object",
            "required": ["type", "roomId", "peerId"],
            "properties": {
                "type": { "const": "PEER_LEFT" },
                "roomId": { "type": "string" },
                "peerId": { "type": "string" }
            }
        }
    },
    "oneOf": [
        { "$ref": "#/definitions/JoinMessage" },
        { "$ref": "#/definitions/OfferMessage" },
        { "$ref": "#/definitions/AnswerMessage" },
        { "$ref": "#/definitions/CandidateMessage" },
        { "$ref": "#/definitions/LeaveMessage" },
        { "$ref": "#/definitions/ErrorResponse" },
        { "$ref": "#/definitions/PeerJoinedNotification" },
        { "$ref": "#/definitions/PeerLeftNotification" }
    ]
}
```

</details>

---

## 🔧 Solución de Problemas

### El WebSocket no conecta

```bash
# Verificar backend
curl http://192.168.1.24:5100/health    # Debe responder "OK"
docker logs p2p-signaling               # Ver logs del contenedor
```

### Los peers no se conectan entre sí

1. Verificar ICE candidates en la consola del navegador (F12)
2. Probar con STUN de Google primero (sin Coturn)
3. Verificar Coturn: `docker logs p2p-coturn`

### El pipeline falla

1. Gitea → Actions → click en el workflow que falló
2. Verificar runner: `systemctl status gitea-runner`
3. Verificar secretos: Settings → Secrets

### Comandos útiles

```bash
docker ps                        # Ver contenedores
docker logs -f p2p-signaling     # Logs del backend
docker logs -f p2p-frontend      # Logs de nginx
cd infra && docker compose restart  # Reiniciar servicios
cd infra && docker compose down     # Parar todo
```

---

## 📄 Licencia

MIT License - Consulta el archivo LICENSE para más detalles.
