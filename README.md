# P2P File Transfer - Servidor de Señalización WebRTC

> **Servidor de señalización de ultra-baja latencia** para transferencia de archivos peer-to-peer usando WebRTC.

## 📚 Índice

1. [Introducción](#-introducción)
2. [Arquitectura del Sistema](#-arquitectura-del-sistema)
3. [Requisitos](#-requisitos)
4. [Guía de Instalación](#-guía-de-instalación)
5. [Estructura del Proyecto](#-estructura-del-proyecto)
6. [Documentación del Código](#-documentación-del-código)
7. [Flujo de CI/CD con Gitea Actions](#-flujo-de-cicd-con-gitea-actions)
8. [Configuración del Servidor de Producción](#-configuración-del-servidor-de-producción)
9. [Protocolo de Señalización](#-protocolo-de-señalización)
10. [Guía de Desarrollo](#-guía-de-desarrollo)
11. [Solución de Problemas](#-solución-de-problemas)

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
│   ─────────────────────────────────                                         │
│                                                                             │
│   ┌──────────┐        WebSocket         ┌──────────────────┐               │
│   │  Peer A  │◄────────────────────────►│ Signaling Server │               │
│   └────┬─────┘                          └────────┬─────────┘               │
│        │                                         │                          │
│        │  1. JOIN "sala-123"                     │                          │
│        │─────────────────────────────────────────►                          │
│        │                                         │                          │
│        │                                         │  2. JOIN "sala-123"      │
│        │                                         ◄─────────────────────────│
│        │                                         │             ┌──────────┐│
│        │  3. PEER_JOINED                         │             │  Peer B  ││
│        │◄─────────────────────────────────────────             └────┬─────┘│
│        │                                         │                  │      │
│        │  4. Crear OFFER (SDP)                   │                  │      │
│        │─────────────────────────────────────────►──────────────────►      │
│        │                                         │                  │      │
│        │                                         │  5. Crear ANSWER │      │
│        │◄─────────────────────────────────────────◄─────────────────│      │
│        │                                         │                  │      │
│        │  6. Intercambiar ICE Candidates         │                  │      │
│        │◄────────────────────────────────────────►◄─────────────────►      │
│        │                                         │                  │      │
│                                                                             │
│   2. CONEXIÓN DIRECTA (Después de señalización)                             │
│   ─────────────────────────────────────────────                             │
│                                                                             │
│   ┌──────────┐         RTCDataChannel           ┌──────────┐               │
│   │  Peer A  │◄────────────────────────────────►│  Peer B  │               │
│   └──────────┘        (P2P directo)             └──────────┘               │
│                                                                             │
│   Los archivos viajan directamente entre peers,                             │
│   SIN pasar por ningún servidor.                                            │
│                                                                             │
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
| **Peer** | Cada uno de los navegadores/clientes conectados. |
| **Room** | Sala virtual donde se conectan los peers. |

---

## 🏗 Arquitectura del Sistema

### Vista General

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    SERVIDOR DE PRODUCCIÓN (192.168.1.24)                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                         DOCKER COMPOSE                               │  │
│   │                                                                      │  │
│   │  ┌─────────────┐   ┌──────────────────┐   ┌───────────────────┐    │  │
│   │  │    NGINX    │   │    SIGNALING     │   │      COTURN       │    │  │
│   │  │   (proxy)   │   │    (backend)     │   │   (STUN/TURN)     │    │  │
│   │  │   :5080     │──►│    :5100         │   │   :5478           │    │  │
│   │  │             │   │                  │   │                   │    │  │
│   │  │  Frontend   │   │  Java 25         │   │  NAT Traversal    │    │  │
│   │  │  estático   │   │  Virtual Threads │   │                   │    │  │
│   │  │             │   │  ZGC             │   │                   │    │  │
│   │  └─────────────┘   └──────────────────┘   └───────────────────┘    │  │
│   │        │                    │                      │                │  │
│   │        └────────────────────┴──────────────────────┘                │  │
│   │                         Red Docker                                   │  │
│   └─────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
│   ┌─────────────┐   ┌─────────────┐                                        │
│   │   GITEA     │   │  REGISTRY   │                                        │
│   │   Actions   │   │  Docker     │                                        │
│   │   :3000     │──►│  :5050      │                                        │
│   └─────────────┘   └─────────────┘                                        │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

PUERTOS:
  - 5050: Docker Registry (almacena imágenes)
  - 5080: Frontend (Nginx sirve archivos estáticos)
  - 5100: Backend (Signaling Server WebSocket)
  - 5478: STUN/TURN (Coturn para NAT traversal)
```

### Stack Tecnológico

| Componente | Tecnología | Propósito |
|------------|------------|-----------|
| **Backend** | Java 25 + Helidon 4 | Servidor de señalización WebSocket |
| **Frontend** | Vanilla JS | Cliente WebRTC |
| **Proxy** | Nginx | Servir frontend + proxy WebSocket |
| **STUN/TURN** | Coturn | NAT traversal |
| **CI/CD** | Gitea Actions | Automatización de despliegue |
| **Containers** | Docker Compose | Orquestación de servicios |

---

## 📋 Requisitos

### Para Desarrollo (tu máquina local)

- **Java 25** (JDK, no JRE)
- **Maven 3.9+**
- **Docker** (opcional, para testing local)
- **Git**

### Para Producción (192.168.1.24)

- **Docker** y **Docker Compose**
- **Gitea** con Actions habilitado
- **Un runner de Gitea Actions** configurado

---

## 🚀 Guía de Instalación

### Paso 1: Configurar el Runner de Gitea

En el servidor `192.168.1.24`, necesitas un runner que ejecute los jobs de CI/CD.

```bash
# En 192.168.1.24

# 1. Crear directorio para el runner
mkdir -p /opt/gitea-runner
cd /opt/gitea-runner

# 2. Descargar act_runner (el runner oficial de Gitea)
wget https://gitea.com/gitea/act_runner/releases/download/v0.2.6/act_runner-0.2.6-linux-amd64
chmod +x act_runner-0.2.6-linux-amd64
mv act_runner-0.2.6-linux-amd64 act_runner

# 3. Registrar el runner en Gitea
# Ve a tu repo en Gitea > Settings > Actions > Runners > Create new runner
# Copia el token de registro

./act_runner register --instance http://192.168.1.24:3000 --token <TU_TOKEN>

# 4. Iniciar el runner como servicio
./act_runner daemon &
```

### Paso 2: Configurar Docker Registry Local

```bash
# En 192.168.1.24

# 1. Crear directorio para datos del registry
mkdir -p /opt/docker-registry

# 2. Arrancar registry (ya está en docker-compose, pero por si quieres independiente)
docker run -d \
  --name registry \
  --restart always \
  -p 5000:5000 \
  -v /opt/docker-registry:/var/lib/registry \
  registry:2

# 3. Configurar Docker para permitir registry inseguro (sin TLS)
# Editar /etc/docker/daemon.json
cat > /etc/docker/daemon.json << 'EOF'
{
  "insecure-registries": ["192.168.1.24:5000"]
}
EOF

# 4. Reiniciar Docker
systemctl restart docker
```

### Paso 3: Configurar Secretos en Gitea

En tu repositorio de Gitea:

1. Ve a **Settings > Secrets and Variables > Actions**
2. Añade el secreto:
   - `DEPLOY_SSH_KEY`: Tu clave privada SSH para conectar al servidor

```bash
# Generar clave SSH si no tienes una
ssh-keygen -t ed25519 -f ~/.ssh/gitea_deploy -N ""

# Copiar clave pública al servidor
ssh-copy-id -i ~/.ssh/gitea_deploy.pub root@192.168.1.24

# El contenido de ~/.ssh/gitea_deploy (PRIVADA) es lo que va en DEPLOY_SSH_KEY
cat ~/.ssh/gitea_deploy
```

### Paso 4: Push y Deploy

```bash
# En tu máquina de desarrollo

# 1. Añadir remote de Gitea
git remote add gitea http://192.168.1.24:3000/tu-usuario/file-p2p.git

# 2. Push
git push gitea main

# ¡El pipeline se ejecutará automáticamente!
```

---

## 📁 Estructura del Proyecto

```
file-p2p/
│
├── 📁 src/main/java/com/p2p/          # Código Java del backend
│   └── App.java                        # Clase principal (todo el servidor)
│
├── 📁 src/main/resources/             # Recursos de configuración
│   ├── application.yaml               # Configuración de Helidon
│   └── logging.properties             # Configuración de logs
│
├── 📁 frontend/                       # Código del cliente web
│   ├── index.html                     # Página principal
│   └── signaling.js                   # Lógica WebRTC
│
├── 📁 nginx/                          # Configuración de Nginx
│   ├── nginx.conf                     # Configuración principal
│   └── default.conf                   # Configuración del sitio
│
├── 📁 coturn/                         # Configuración de STUN/TURN
│   └── turnserver.conf                # Configuración de Coturn
│
├── 📁 docs/                           # Documentación adicional
│   └── signaling-protocol.schema.json # Esquema JSON del protocolo
│
├── 📁 test/                           # Tests
│   ├── package.json                   # Dependencias de test
│   └── test-signaling.js              # Tests del protocolo
│
├── 📁 .gitea/workflows/               # Workflows de CI/CD
│   └── ci.yml                         # Pipeline principal
│
├── pom.xml                            # Configuración Maven (dependencias Java)
├── Dockerfile                         # Cómo construir la imagen Docker
├── docker-compose.yml                 # Servicios Docker
├── docker-compose.yml                 # Servicios Docker (dev y prod)
├── run.sh                             # Script para ejecutar localmente
└── README.md                          # Este archivo
```

---

## 📖 Documentación del Código

### Backend (App.java)

El archivo `src/main/java/com/p2p/App.java` contiene todo el servidor. Vamos a analizar cada parte:

#### 1. Estructura General

```java
public final class App {
    // Configuración
    private static final int SERVER_PORT = 8080;
    private static final int MAX_PEERS_PER_ROOM = 2;
    
    // Jackson para JSON
    private static final ObjectMapper JSON = createOptimizedMapper();
    
    // Estructuras de datos
    private static final ConcurrentHashMap<String, Set<WsSession>> ROOMS = ...;
    private static final ConcurrentHashMap<WsSession, String> SESSION_TO_ROOM = ...;
    
    // WebSocket Listener
    private static final class SignalingListener implements WsListener { ... }
    
    // Main
    public static void main(String[] args) { ... }
}
```

#### 2. DTOs (Data Transfer Objects)

```java
// Mensaje que recibimos del cliente
// @JsonIgnoreProperties ignora campos que no nos interesan
@JsonIgnoreProperties(ignoreUnknown = true)
public record SignalingEnvelope(
    MessageType type,    // Tipo: JOIN, OFFER, ANSWER, CANDIDATE, LEAVE
    String roomId,       // ID de la sala
    Object payload       // Contenido (SDP, ICE candidate, etc.) - NO lo parseamos
) {}

// Tipos de mensaje
public enum MessageType {
    JOIN,           // Unirse a sala
    OFFER,          // Enviar oferta SDP
    ANSWER,         // Responder con SDP
    CANDIDATE,      // Enviar ICE candidate
    LEAVE,          // Salir de sala
    ERROR,          // Error del servidor
    PEER_JOINED,    // Notificación: otro peer entró
    PEER_LEFT       // Notificación: otro peer salió
}
```

#### 3. Estructuras de Datos Concurrentes

```java
// ROOMS: Mapa de roomId -> conjunto de sesiones
// ┌─────────────┐
// │   ROOMS     │
// ├─────────────┤
// │ "sala-1" ──►│ {Session1, Session2}
// │ "sala-2" ──►│ {Session3}
// │ "sala-3" ──►│ {Session4, Session5}
// └─────────────┘
private static final ConcurrentHashMap<String, Set<WsSession>> ROOMS = new ConcurrentHashMap<>();

// SESSION_TO_ROOM: Mapa inverso para O(1) cleanup
// ┌──────────────────┐
// │ SESSION_TO_ROOM  │
// ├──────────────────┤
// │ Session1 ──────► │ "sala-1"
// │ Session2 ──────► │ "sala-1"
// │ Session3 ──────► │ "sala-2"
// └──────────────────┘
//
// ¿Por qué necesitamos el mapa inverso?
// Cuando un socket se desconecta, necesitamos saber en qué sala estaba
// para eliminarlo. Sin el mapa inverso, tendríamos que iterar por todas
// las salas buscando la sesión, lo cual sería O(n). Con el mapa inverso,
// es O(1).
private static final ConcurrentHashMap<WsSession, String> SESSION_TO_ROOM = new ConcurrentHashMap<>();
```

#### 4. WebSocket Listener

```java
private static final class SignalingListener implements WsListener {
    
    @Override
    public void onOpen(WsSession session) {
        // Se llama cuando un cliente conecta
        // Generamos un ID único para identificar esta sesión
        String sessionId = generateSessionId(session);
        SESSION_IDS.put(session, sessionId);
    }
    
    @Override
    public void onMessage(WsSession session, String text, boolean last) {
        // Se llama cuando recibimos un mensaje
        // 1. Parsear JSON (solo type y roomId)
        // 2. Enrutar según tipo de mensaje
    }
    
    @Override
    public void onClose(WsSession session, int status, String reason) {
        // Se llama cuando el cliente desconecta
        // Limpiamos la sesión de todas las estructuras
        cleanupSession(session);
    }
}
```

#### 5. Handlers de Mensajes

```java
// JOIN: Unirse a una sala
private void handleJoin(WsSession session, SignalingEnvelope envelope) {
    String roomId = envelope.roomId();
    
    // 1. Verificar que no está ya en una sala
    if (SESSION_TO_ROOM.containsKey(session)) {
        sendError(session, "Ya estás en una sala");
        return;
    }
    
    // 2. Obtener o crear la sala
    Set<WsSession> room = ROOMS.computeIfAbsent(roomId, k -> new CopyOnWriteArraySet<>());
    
    // 3. Verificar límite de peers
    if (room.size() >= MAX_PEERS_PER_ROOM) {
        sendError(session, "Sala llena");
        return;
    }
    
    // 4. Añadir a la sala
    room.add(session);
    SESSION_TO_ROOM.put(session, roomId);
    
    // 5. Notificar a otros peers
    notifyPeers(room, session, ServerMessage.peerJoined(roomId, sessionId));
}

// OFFER/ANSWER/CANDIDATE: Reenviar a otros peers
private void handleForward(WsSession session, String originalMessage) {
    // IMPORTANTE: No parseamos el payload completo.
    // Simplemente reenviamos el mensaje original a los otros peers.
    // Esto ahorra CPU y evita errores de serialización.
    
    String roomId = SESSION_TO_ROOM.get(session);
    Set<WsSession> room = ROOMS.get(roomId);
    
    for (WsSession peer : room) {
        if (peer != session) {
            peer.send(originalMessage, true);  // true = último fragmento
        }
    }
}
```

### Frontend (signaling.js)

#### 1. Clase SignalingClient

```javascript
class SignalingClient {
    constructor(roomId) {
        this.roomId = roomId;      // ID de la sala
        this.ws = null;            // Conexión WebSocket
        this.handlers = new Map(); // Callbacks para cada tipo de mensaje
    }
    
    // Conectar al servidor
    async connect() {
        this.ws = new WebSocket(CONFIG.SIGNALING_URL);
        
        this.ws.onmessage = (event) => {
            const msg = JSON.parse(event.data);
            
            // Buscar handler registrado para este tipo
            const handler = this.handlers.get(msg.type);
            if (handler) handler(msg);
        };
    }
    
    // Registrar handler para un tipo de mensaje
    on(type, handler) {
        this.handlers.set(type, handler);
    }
    
    // Enviar mensaje
    send(message) {
        this.ws.send(JSON.stringify(message));
    }
}
```

#### 2. Clase P2PConnection

```javascript
class P2PConnection {
    constructor(signaling) {
        this.signaling = signaling;
        this.pc = null;           // RTCPeerConnection
        this.dataChannel = null;  // Canal de datos
    }
    
    async initialize() {
        // Crear conexión WebRTC
        this.pc = new RTCPeerConnection({
            iceServers: CONFIG.ICE_SERVERS
        });
        
        // Cuando encontramos un ICE candidate, enviarlo al otro peer
        this.pc.onicecandidate = (event) => {
            if (event.candidate) {
                this.signaling.sendCandidate(event.candidate);
            }
        };
    }
}
```

#### 3. Backpressure (Control de flujo)

```javascript
async sendFile(file) {
    const reader = file.stream().getReader();
    
    while (true) {
        // ⚠️ CRÍTICO: Esperar si el buffer está lleno
        await this._waitForBufferDrain();
        
        const { done, value } = await reader.read();
        if (done) break;
        
        this.dataChannel.send(value);
    }
}

_waitForBufferDrain() {
    return new Promise((resolve) => {
        const check = () => {
            // Si el buffer está por debajo del umbral, continuar
            if (this.dataChannel.bufferedAmount < CONFIG.BUFFER_HIGH_THRESHOLD) {
                resolve();
            } else {
                // Si no, esperar y volver a comprobar
                setTimeout(check, 10);
            }
        };
        check();
    });
}
```

---

## 🔄 Flujo de CI/CD con Gitea Actions

### Diagrama del Pipeline

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         PIPELINE CI/CD                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   git push                                                                  │
│      │                                                                      │
│      ▼                                                                      │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                        JOB: build                                    │  │
│   │                                                                      │  │
│   │  1. 📥 Checkout código                                              │  │
│   │  2. ☕ Configurar Java 25                                            │  │
│   │  3. 🔨 mvn clean package                                             │  │
│   │  4. 💾 Guardar JAR como artefacto                                   │  │
│   │                                                                      │  │
│   └───────────────────────────┬─────────────────────────────────────────┘  │
│                               │                                             │
│                               ▼                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                        JOB: docker                                   │  │
│   │                        (needs: build)                                │  │
│   │                                                                      │  │
│   │  1. 📥 Checkout código                                              │  │
│   │  2. 🏷️ Generar tags (latest, v1.0.0, sha-abc123)                    │  │
│   │  3. 🐳 docker build + push a 192.168.1.24:5000                      │  │
│   │                                                                      │  │
│   └───────────────────────────┬─────────────────────────────────────────┘  │
│                               │                                             │
│                               ▼                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                        JOB: deploy                                   │  │
│   │                        (needs: docker)                               │  │
│   │                                                                      │  │
│   │  1. 🔑 Configurar SSH                                               │  │
│   │  2. 📤 scp archivos de configuración                                │  │
│   │  3. 🚀 ssh: docker-compose down && up                               │  │
│   │  4. ✅ Verificar health checks                                      │  │
│   │                                                                      │  │
│   └─────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Archivo: `.gitea/workflows/ci.yml`

El archivo está exhaustivamente documentado. Cada step tiene comentarios explicando:
- Qué hace
- Por qué es necesario
- Qué comandos ejecuta

---

## ⚙️ Configuración del Servidor de Producción

### Puertos que deben estar abiertos

| Puerto | Servicio | Protocolo | Descripción |
|--------|----------|-----------|-------------|
| 80 | Nginx | TCP | Frontend web |
| 8080 | Signaling | TCP | WebSocket API (directo, sin proxy) |
| 3478 | Coturn | UDP/TCP | STUN/TURN |
| 5000 | Registry | TCP | Docker Registry |
| 3000 | Gitea | TCP | Interfaz web Gitea |

### Estructura en el servidor

```
/opt/p2p-signaling/
├── docker-compose.yml      # Copiado por el pipeline
├── frontend/               # Archivos estáticos
│   ├── index.html
│   └── signaling.js
├── nginx/                  # Configuración Nginx
│   ├── nginx.conf
│   └── default.conf
└── coturn/                 # Configuración TURN
    └── turnserver.conf
```

---

## 📨 Protocolo de Señalización

### Formato de Mensajes

Todos los mensajes son JSON con esta estructura:

```json
{
    "type": "TIPO_DE_MENSAJE",
    "roomId": "identificador-de-sala",
    "payload": { ... }  // Opcional, según el tipo
}
```

### Flujo Completo

```
Peer A                          Servidor                          Peer B
  │                                │                                │
  │  {"type":"JOIN",               │                                │
  │   "roomId":"sala-1"}           │                                │
  │───────────────────────────────►│                                │
  │                                │                                │
  │                                │  {"type":"JOIN",               │
  │                                │   "roomId":"sala-1"}           │
  │                                │◄───────────────────────────────│
  │                                │                                │
  │  {"type":"PEER_JOINED",        │                                │
  │   "peerId":"peer-b123"}        │                                │
  │◄───────────────────────────────│                                │
  │                                │                                │
  │  {"type":"OFFER",              │                                │
  │   "roomId":"sala-1",           │                                │
  │   "payload":{"sdp":{...}}}     │  (reenvía tal cual)            │
  │───────────────────────────────►│───────────────────────────────►│
  │                                │                                │
  │                                │  {"type":"ANSWER",             │
  │  (reenvía tal cual)            │   "roomId":"sala-1",           │
  │◄───────────────────────────────│   "payload":{"sdp":{...}}}     │
  │                                │◄───────────────────────────────│
  │                                │                                │
  │  {"type":"CANDIDATE",...}      │                                │
  │◄──────────────────────────────►│◄──────────────────────────────►│
  │  (varios intercambios)         │                                │
  │                                │                                │
  │════════════════════════════════════════════════════════════════│
  │              CONEXIÓN P2P ESTABLECIDA                          │
  │                  (ya no necesitan el servidor)                 │
  │════════════════════════════════════════════════════════════════│
```

---

## 🛠 Guía de Desarrollo

### Ejecutar Localmente

```bash
# Opción 1: Con Maven (necesitas Java 25)
mvn clean compile exec:java

# Opción 2: Con el script
./run.sh

# Opción 3: Con Docker Compose (desarrollo)
docker-compose up --build
```

### Testing Manual

1. Abre `frontend/index.html` en dos navegadores/pestañas
2. Introduce el mismo Room ID en ambos
3. Conecta ambos
4. Selecciona un archivo en uno y envíalo

### Añadir Logs de Debug

En `App.java`:
```java
LOG.log(Level.INFO, "Mensaje: {0}", variable);
```

En `signaling.js`:
```javascript
console.log('[DEBUG]', mensaje);
```

---

## 🔧 Solución de Problemas

### El WebSocket no conecta

1. **Verifica que el servidor está corriendo:**
   ```bash
   curl http://192.168.1.24:8080/health
   # Debe responder "OK"
   ```

2. **Verifica los logs del contenedor:**
   ```bash
   docker logs p2p-signaling
   ```

3. **Verifica que Nginx hace proxy correctamente:**
   ```bash
   # En el servidor
   docker logs p2p-frontend
   ```

### Los peers no se conectan entre sí

1. **Verifica ICE candidates en la consola del navegador**
2. **Prueba con los STUN de Google primero** (sin tu Coturn)
3. **Verifica que Coturn está corriendo:**
   ```bash
   docker logs p2p-coturn
   ```

### El pipeline falla

1. **Revisa los logs en Gitea:** Repo > Actions > Click en el workflow
2. **Verifica que el runner está corriendo:**
   ```bash
   ps aux | grep act_runner
   ```
3. **Verifica los secretos:** Settings > Secrets

---

## 📄 Licencia

MIT License - Consulta el archivo LICENSE para más detalles.

