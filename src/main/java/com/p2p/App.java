package com.p2p;

// ═══════════════════════════════════════════════════════════════════════════════
// IMPORTS - Librerías necesarias
// ═══════════════════════════════════════════════════════════════════════════════
//
// Jackson: Librería para serializar/deserializar JSON
// - ObjectMapper: Convierte objetos Java ↔ JSON
// - BlackbirdModule: Optimización que evita usar reflexión (más rápido)
// - @JsonProperty: Indica qué campo JSON corresponde a qué campo Java
// - @JsonIgnoreProperties: Ignora campos desconocidos (no falla si hay campos extra)

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.module.blackbird.BlackbirdModule;

// Helidon: Framework web que usamos
// - WebServer: El servidor HTTP/WebSocket
// - WsRouting: Configuración de rutas WebSocket
// - WsListener: Interfaz que implementamos para manejar eventos WebSocket
// - WsSession: Representa una conexión WebSocket individual

import io.helidon.webserver.WebServer;
import io.helidon.webserver.websocket.WsRouting;
import io.helidon.websocket.WsListener;
import io.helidon.websocket.WsSession;

// Logging: Sistema de logs de Java
// - Logger: Para escribir mensajes de log
// - Level: Niveles de severidad (INFO, WARNING, ERROR, etc.)

import java.lang.System.Logger;
import java.lang.System.Logger.Level;

// Colecciones concurrentes: Estructuras de datos thread-safe
// - ConcurrentHashMap: HashMap que puede ser accedido por múltiples hilos simultáneamente
// - CopyOnWriteArraySet: Set que crea una copia al modificar (seguro para iteración)
// - Set: Interfaz de conjunto (sin duplicados)

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 *                    P2P SIGNALING SERVER - CLASE PRINCIPAL
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │                         ¿QUÉ HACE ESTE SERVIDOR?                           │
 * ├─────────────────────────────────────────────────────────────────────────────┤
 * │                                                                             │
 * │  Este servidor actúa como INTERMEDIARIO para establecer conexiones          │
 * │  WebRTC entre dos navegadores (peers).                                      │
 * │                                                                             │
 * │  WebRTC permite comunicación directa peer-to-peer, pero primero los         │
 * │  peers necesitan intercambiar información de conexión (SDP, ICE).           │
 * │  Este servidor facilita ese intercambio.                                    │
 * │                                                                             │
 * │  FLUJO:                                                                     │
 * │  1. Peer A conecta por WebSocket y se une a "sala-123"                      │
 * │  2. Peer B conecta por WebSocket y se une a "sala-123"                      │
 * │  3. Peer A envía OFFER (descripción de su conexión) → servidor → Peer B     │
 * │  4. Peer B envía ANSWER → servidor → Peer A                                 │
 * │  5. Ambos intercambian CANDIDATES (rutas de red posibles)                   │
 * │  6. Conexión P2P establecida, ¡ya no necesitan este servidor!               │
 * │                                                                             │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │                      OPTIMIZACIONES IMPLEMENTADAS                          │
 * ├─────────────────────────────────────────────────────────────────────────────┤
 * │                                                                             │
 * │  1. VIRTUAL THREADS (Java 21+)                                              │
 * │     - Un hilo virtual por conexión WebSocket                                │
 * │     - Los hilos virtuales son muy ligeros (~1KB vs ~1MB de hilos normales)  │
 * │     - Permite miles de conexiones concurrentes                              │
 * │                                                                             │
 * │  2. ZGC GENERATIONAL                                                        │
 * │     - Garbage Collector de ultra-baja latencia                              │
 * │     - Pausas < 1ms incluso con heaps grandes                                │
 * │     - Ideal para aplicaciones en tiempo real                                │
 * │                                                                             │
 * │  3. ESTRUCTURAS LOCK-FREE                                                   │
 * │     - ConcurrentHashMap no bloquea al leer                                  │
 * │     - Múltiples hilos pueden operar simultáneamente                         │
 * │                                                                             │
 * │  4. O(1) CLEANUP                                                            │
 * │     - Mapa inverso para limpieza instantánea al desconectar                 │
 * │     - Sin necesidad de iterar por todas las salas                           │
 * │                                                                             │
 * │  5. PAYLOAD AGNOSTIC                                                        │
 * │     - No deserializamos el contenido SDP/ICE                                │
 * │     - Solo leemos type y roomId, el resto se reenvía tal cual               │
 * │     - Ahorra CPU y evita problemas de compatibilidad                        │
 * │                                                                             │
 * │  6. JACKSON BLACKBIRD                                                       │
 * │     - Genera bytecode en lugar de usar reflexión                            │
 * │     - JSON parsing más rápido                                               │
 * │                                                                             │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * @author P2P Team
 * @version 1.0.0
 */
public final class App {

    // ═══════════════════════════════════════════════════════════════════════════
    //                              LOGGER
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // El logger nos permite escribir mensajes informativos, warnings y errores.
    // Es mucho mejor que System.out.println() porque:
    // - Incluye timestamp automáticamente
    // - Permite filtrar por nivel (INFO, WARNING, ERROR)
    // - Se puede redirigir a archivos
    // - Es thread-safe
    //
    // Uso:
    //   LOG.log(Level.INFO, "Mensaje con parámetro: {0}", variable);
    // ═══════════════════════════════════════════════════════════════════════════

    private static final Logger LOG = System.getLogger(App.class.getName());

    // ═══════════════════════════════════════════════════════════════════════════
    //                    CONSTANTES DE CONFIGURACIÓN
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // Estas constantes definen el comportamiento del servidor.
    // Se pueden sobrescribir con variables de entorno o propiedades del sistema.
    //
    // Integer.getInteger("nombre", valorPorDefecto):
    //   - Busca la propiedad del sistema "nombre"
    //   - Si no existe, usa valorPorDefecto
    //   - Para pasarla: java -Dserver.port=9090 -jar app.jar
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Puerto en el que escucha el servidor.
     * Se puede cambiar con: -Dserver.port=9090
     */
    private static final int SERVER_PORT = Integer.getInteger("server.port", 8080);

    /**
     * Máximo de peers permitidos por sala.
     * Para transferencia de archivos P2P, normalmente son 2.
     * Se puede cambiar con: -Droom.max.peers=4
     */
    private static final int MAX_PEERS_PER_ROOM = Integer.getInteger("room.max.peers", 2);

    /**
     * Timeout de inactividad para WebSockets (en segundos).
     * Después de este tiempo sin mensajes, la conexión se cierra.
     */
    private static final int WEBSOCKET_IDLE_TIMEOUT_SECONDS = Integer.getInteger("ws.idle.timeout", 300);

    // ═══════════════════════════════════════════════════════════════════════════
    //                         JACKSON OBJECTMAPPER
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // ObjectMapper es la clase principal de Jackson para JSON.
    // Es THREAD-SAFE, por lo que podemos tener una única instancia compartida.
    //
    // ¿Por qué usamos Blackbird?
    // Jackson normalmente usa reflexión para acceder a los campos de las clases.
    // Blackbird genera bytecode optimizado, evitando la reflexión y siendo más rápido.
    // ═══════════════════════════════════════════════════════════════════════════

    private static final ObjectMapper JSON = createOptimizedMapper();

    /**
     * Crea y configura el ObjectMapper optimizado.
     *
     * @return ObjectMapper configurado con BlackbirdModule
     */
    private static ObjectMapper createOptimizedMapper() {
        ObjectMapper mapper = new ObjectMapper();

        // Registrar el módulo Blackbird para optimización sin reflexión
        // Esto hace que la serialización/deserialización sea más rápida
        mapper.registerModule(new BlackbirdModule());

        return mapper;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    //                         DTOs (Data Transfer Objects)
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // Los DTOs son clases simples que representan los datos que enviamos/recibimos.
    // Usamos Java Records porque:
    // - Son inmutables (no se pueden modificar después de crear)
    // - Generan automáticamente constructor, getters, equals, hashCode, toString
    // - Muy concisos y fáciles de leer
    //
    // Ejemplo de Record:
    //   record Persona(String nombre, int edad) {}
    //   // Equivale a una clase con constructor, getName(), getEdad(), etc.
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * ─────────────────────────────────────────────────────────────────────────
     * SignalingEnvelope: Envoltorio para todos los mensajes de señalización
     * ─────────────────────────────────────────────────────────────────────────
     *
     * Todos los mensajes que recibimos de los clientes tienen esta estructura:
     * {
     *     "type": "JOIN",           // Tipo de mensaje
     *     "roomId": "sala-123",     // ID de la sala
     *     "payload": { ... }        // Contenido adicional (SDP, ICE, etc.)
     * }
     *
     * @JsonIgnoreProperties(ignoreUnknown = true):
     *   Si el JSON tiene campos que no están en esta clase, los ignora.
     *   Sin esto, Jackson lanzaría una excepción.
     *
     * @JsonProperty("nombre"):
     *   Indica qué campo del JSON corresponde a este campo Java.
     *   Es útil si el nombre en Java es diferente al del JSON.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SignalingEnvelope(
        @JsonProperty("type") MessageType type,      // Tipo de mensaje (JOIN, OFFER, etc.)
        @JsonProperty("roomId") String roomId,       // ID de la sala
        @JsonProperty("maxPeers") Integer maxPeers,  // Máximo de peers (solo para JOIN)
        @JsonProperty("payload") Object payload      // Contenido opaco (NO lo deserializamos profundamente)
    ) {}

    /**
     * ─────────────────────────────────────────────────────────────────────────
     * MessageType: Tipos de mensajes soportados
     * ─────────────────────────────────────────────────────────────────────────
     *
     * Enum es una lista fija de valores posibles.
     * Jackson convierte automáticamente "JOIN" (string) ↔ MessageType.JOIN (enum)
     */
    public enum MessageType {
        // Mensajes del CLIENTE al servidor
        JOIN,           // Unirse a una sala
        OFFER,          // Enviar oferta SDP al otro peer
        ANSWER,         // Responder con SDP al otro peer
        CANDIDATE,      // Enviar ICE candidate
        LEAVE,          // Salir de la sala

        // Mensajes del SERVIDOR al cliente
        ERROR,          // Notificación de error
        ROOM_INFO,      // Información de la sala al unirse
        PEER_JOINED,    // Notificación: otro peer entró a la sala
        PEER_LEFT       // Notificación: otro peer salió de la sala
    }

    /**
     * ─────────────────────────────────────────────────────────────────────────
     * ServerMessage: Mensajes que el servidor envía a los clientes
     * ─────────────────────────────────────────────────────────────────────────
     *
     * Usado para notificaciones y errores.
     * Incluye métodos factory estáticos para crear mensajes comunes.
     */
    public record ServerMessage(
        @JsonProperty("type") MessageType type,      // Tipo de mensaje
        @JsonProperty("roomId") String roomId,       // ID de la sala
        @JsonProperty("message") String message,     // Mensaje descriptivo
        @JsonProperty("peerId") String peerId        // ID del peer relacionado
    ) {
        /**
         * Crea un mensaje de error.
         *
         * @param roomId ID de la sala (puede ser null)
         * @param message Descripción del error
         * @return ServerMessage de tipo ERROR
         */
        public static ServerMessage error(String roomId, String message) {
            return new ServerMessage(MessageType.ERROR, roomId, message, null);
        }

        /**
         * Crea una notificación de que un peer se unió.
         *
         * @param roomId ID de la sala
         * @param peerId ID del peer que se unió
         * @return ServerMessage de tipo PEER_JOINED
         */
        public static ServerMessage peerJoined(String roomId, String peerId) {
            return new ServerMessage(MessageType.PEER_JOINED, roomId, "Peer joined", peerId);
        }

        /**
         * Crea una notificación de que un peer se fue.
         *
         * @param roomId ID de la sala
         * @param peerId ID del peer que se fue
         * @return ServerMessage de tipo PEER_LEFT
         */
        public static ServerMessage peerLeft(String roomId, String peerId) {
            return new ServerMessage(MessageType.PEER_LEFT, roomId, "Peer left", peerId);
        }
    }

    /**
     * ─────────────────────────────────────────────────────────────────────────
     * RoomInfoMessage: Información de la sala enviada al unirse
     * ─────────────────────────────────────────────────────────────────────────
     */
    public record RoomInfoMessage(
        @JsonProperty("type") MessageType type,
        @JsonProperty("roomId") String roomId,
        @JsonProperty("maxPeers") int maxPeers,
        @JsonProperty("currentPeers") int currentPeers,
        @JsonProperty("isCreator") boolean isCreator,
        @JsonProperty("message") String message
    ) {
        public static RoomInfoMessage create(String roomId, int maxPeers, int currentPeers, boolean isCreator) {
            String msg = isCreator
                ? "Sala creada. Eres el creador."
                : "Te has unido a una sala existente.";
            return new RoomInfoMessage(MessageType.ROOM_INFO, roomId, maxPeers, currentPeers, isCreator, msg);
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    //                    ESTRUCTURAS DE DATOS CONCURRENTES
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // Estas estructuras almacenan el estado del servidor:
    // - Qué salas existen
    // - Qué peers están en cada sala
    // - En qué sala está cada peer (para limpieza rápida)
    //
    // ¿Por qué ConcurrentHashMap?
    // - HashMap normal NO es thread-safe
    // - Si dos hilos modifican un HashMap a la vez, se puede corromper
    // - ConcurrentHashMap permite acceso concurrente seguro
    // - Las lecturas no bloquean, las escrituras bloquean solo el segmento afectado
    //
    // ¿Por qué CopyOnWriteArraySet?
    // - HashSet normal NO es thread-safe
    // - CopyOnWriteArraySet crea una copia interna al modificar
    // - Es seguro iterar mientras otro hilo modifica
    // - Ideal cuando hay muchas más lecturas que escrituras
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * ROOMS: Mapa de salas
     *
     * Clave: ID de la sala (ej: "sala-123")
     * Valor: Conjunto de sesiones WebSocket en esa sala
     *
     * Ejemplo:
     * {
     *   "sala-123": [Session1, Session2],
     *   "sala-456": [Session3]
     * }
     */
    private static final ConcurrentHashMap<String, Set<WsSession>> ROOMS = new ConcurrentHashMap<>();

    /**
     * ROOM_MAX_PEERS: Máximo de peers permitidos por sala
     *
     * Cada sala puede tener un límite diferente configurado por el creador.
     * Si no está configurado, se usa MAX_PEERS_PER_ROOM por defecto.
     *
     * Clave: ID de la sala
     * Valor: Máximo de peers
     */
    private static final ConcurrentHashMap<String, Integer> ROOM_MAX_PEERS = new ConcurrentHashMap<>();

    /**
     * SESSION_TO_ROOM: Mapa inverso (sesión → sala)
     *
     * ¿Por qué necesitamos esto?
     * Cuando un WebSocket se desconecta, recibimos solo la sesión.
     * Sin este mapa, tendríamos que buscar en TODAS las salas para encontrar
     * dónde estaba esa sesión. Con muchas salas, sería lento (O(n)).
     *
     * Con el mapa inverso, la búsqueda es O(1):
     *   String roomId = SESSION_TO_ROOM.get(session); // Instantáneo
     *
     * Clave: Sesión WebSocket
     * Valor: ID de la sala donde está
     */
    private static final ConcurrentHashMap<WsSession, String> SESSION_TO_ROOM = new ConcurrentHashMap<>();

    /**
     * SESSION_IDS: IDs únicos para cada sesión
     *
     * Cada conexión WebSocket recibe un ID legible (ej: "peer-a1b2c3-f4e5").
     * Útil para:
     * - Logs más legibles
     * - Identificar peers en el frontend
     * - Debug
     */
    private static final ConcurrentHashMap<WsSession, String> SESSION_IDS = new ConcurrentHashMap<>();

    // ═══════════════════════════════════════════════════════════════════════════
    //                       WEBSOCKET LISTENER
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // WsListener es una interfaz de Helidon que define los eventos WebSocket:
    // - onOpen: Cuando un cliente conecta
    // - onMessage: Cuando recibimos un mensaje
    // - onClose: Cuando el cliente desconecta
    // - onError: Cuando hay un error
    //
    // Esta clase implementa la lógica de señalización.
    // Es STATELESS: no tiene campos de instancia, todo el estado está en los
    // mapas estáticos de arriba.
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * SignalingListener: Maneja todos los eventos WebSocket
     *
     * Cada método se ejecuta en el Virtual Thread asignado a esa conexión.
     * Helidon crea automáticamente un Virtual Thread por conexión.
     */
    private static final class SignalingListener implements WsListener {

        /**
         * ─────────────────────────────────────────────────────────────────────
         * onOpen: Llamado cuando un nuevo cliente conecta
         * ─────────────────────────────────────────────────────────────────────
         *
         * Aquí NO sabemos a qué sala quiere unirse el cliente.
         * Solo generamos un ID y esperamos a que envíe un mensaje JOIN.
         *
         * @param session La sesión WebSocket del nuevo cliente
         */
        @Override
        public void onOpen(WsSession session) {
            // Generar un ID único para esta sesión
            // Usamos el hash del objeto + timestamp para unicidad
            String sessionId = generateSessionId(session);
            SESSION_IDS.put(session, sessionId);

            LOG.log(Level.INFO, "🔌 Nueva conexión WebSocket: {0}", sessionId);
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * onMessage: Llamado cuando recibimos un mensaje del cliente
         * ─────────────────────────────────────────────────────────────────────
         *
         * Este es el CORAZÓN del servidor. Aquí procesamos todos los mensajes.
         *
         * Flujo:
         * 1. Parsear JSON (solo type y roomId)
         * 2. Validar que tiene los campos necesarios
         * 3. Enrutar al handler correspondiente según el tipo
         *
         * @param session La sesión que envió el mensaje
         * @param text El mensaje como string (JSON)
         * @param last true si es el último fragmento (WebSocket permite fragmentación)
         */
        @Override
        public void onMessage(WsSession session, String text, boolean last) {
            // ─────────────────────────────────────────────────────────────────
            // PASO 1: Parsear JSON
            // ─────────────────────────────────────────────────────────────────
            // Usamos Jackson para convertir el string JSON a un objeto Java.
            // Si el JSON es inválido, enviamos error y salimos.

            SignalingEnvelope envelope;
            try {
                envelope = JSON.readValue(text, SignalingEnvelope.class);
            } catch (JsonProcessingException e) {
                LOG.log(Level.WARNING, "❌ JSON inválido de {0}: {1}",
                        getSessionId(session), e.getMessage());
                sendError(session, null, "Formato JSON inválido");
                return;
            }

            // ─────────────────────────────────────────────────────────────────
            // PASO 2: Validar campos requeridos
            // ─────────────────────────────────────────────────────────────────

            if (envelope.type() == null) {
                sendError(session, envelope.roomId(), "Falta el campo 'type'");
                return;
            }

            // ─────────────────────────────────────────────────────────────────
            // PASO 3: Enrutar según tipo de mensaje
            // ─────────────────────────────────────────────────────────────────
            // Usamos switch expression (Java 14+) para enrutar.
            // Es más limpio y seguro que if-else.

            switch (envelope.type()) {
                case JOIN -> handleJoin(session, envelope);
                case OFFER, ANSWER, CANDIDATE -> handleForward(session, envelope, text);
                case LEAVE -> handleLeave(session, envelope);
                default -> sendError(session, envelope.roomId(),
                        "Tipo de mensaje desconocido: " + envelope.type());
            }
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * onClose: Llamado cuando el cliente desconecta
         * ─────────────────────────────────────────────────────────────────────
         *
         * Puede ser porque:
         * - El usuario cerró la pestaña
         * - Pérdida de conexión de red
         * - El servidor cerró la conexión
         * - Timeout de inactividad
         *
         * @param session La sesión que se cerró
         * @param status Código de estado WebSocket (ej: 1000 = normal, 1006 = error)
         * @param reason Razón del cierre (puede estar vacío)
         */
        @Override
        public void onClose(WsSession session, int status, String reason) {
            String sessionId = getSessionId(session);

            // Limpiar la sesión de todas las estructuras de datos
            cleanupSession(session);

            LOG.log(Level.INFO, "🔌 Conexión cerrada: {0}, código={1}, razón={2}",
                    sessionId, status, reason);
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * onError: Llamado cuando hay un error en la conexión
         * ─────────────────────────────────────────────────────────────────────
         *
         * Normalmente seguido de onClose.
         *
         * @param session La sesión con error
         * @param t La excepción que ocurrió
         */
        @Override
        public void onError(WsSession session, Throwable t) {
            LOG.log(Level.WARNING, "⚠️ Error en WebSocket {0}: {1}",
                    getSessionId(session), t.getMessage());

            // Limpiar por si acaso (onClose también lo hará)
            cleanupSession(session);
        }

        // ═══════════════════════════════════════════════════════════════════════
        //                      HANDLERS DE MENSAJES
        // ═══════════════════════════════════════════════════════════════════════

        /**
         * ─────────────────────────────────────────────────────────────────────
         * handleJoin: Procesa solicitud de unirse a una sala
         * ─────────────────────────────────────────────────────────────────────
         *
         * Flujo:
         * 1. Validar roomId
         * 2. Verificar que no está ya en otra sala
         * 3. Obtener o crear la sala
         * 4. Verificar límite de peers
         * 5. Añadir a la sala
         * 6. Notificar a otros peers
         *
         * @param session La sesión que quiere unirse
         * @param envelope El mensaje recibido
         */
        private void handleJoin(WsSession session, SignalingEnvelope envelope) {
            String roomId = envelope.roomId();

            // ─── Validación: roomId requerido ───
            if (roomId == null || roomId.isBlank()) {
                sendError(session, null, "Falta 'roomId' para JOIN");
                return;
            }

            // ─── Validación: no puede estar en dos salas ───
            String currentRoom = SESSION_TO_ROOM.get(session);
            if (currentRoom != null) {
                sendError(session, roomId, "Ya estás en la sala: " + currentRoom);
                return;
            }

            // ─── Obtener o crear la sala ───
            // computeIfAbsent es atómico: si la clave no existe, ejecuta la función
            // y guarda el resultado. Si existe, devuelve el valor existente.
            Set<WsSession> room = ROOMS.computeIfAbsent(roomId, k -> new CopyOnWriteArraySet<>());

            // ─── Determinar si es el creador (sala vacía = creador) ───
            boolean isCreator = room.isEmpty();

            // ─── Determinar maxPeers para esta sala ───
            // SOLO el creador puede definir maxPeers
            // Los demás usan el valor que ya existe
            int maxPeersForRoom;
            if (isCreator) {
                // Es el creador: usar su valor o el default
                if (envelope.maxPeers() != null && envelope.maxPeers() > 0 && envelope.maxPeers() <= 100) {
                    maxPeersForRoom = envelope.maxPeers();
                } else {
                    maxPeersForRoom = MAX_PEERS_PER_ROOM;
                }
                ROOM_MAX_PEERS.put(roomId, maxPeersForRoom);
            } else {
                // No es creador: usar el valor existente
                maxPeersForRoom = ROOM_MAX_PEERS.getOrDefault(roomId, MAX_PEERS_PER_ROOM);
            }

            // ─── Verificar límite de capacidad ───
            if (room.size() >= maxPeersForRoom) {
                sendError(session, roomId,
                        "Sala llena (máximo " + maxPeersForRoom + " peers)");
                return;
            }

            // ─── Añadir a la sala ───
            boolean added = room.add(session);
            if (!added) {
                // Esto no debería pasar, pero por seguridad
                sendError(session, roomId, "Ya estás en esta sala");
                return;
            }

            // ─── Verificación post-add (race condition) ───
            if (room.size() > maxPeersForRoom) {
                room.remove(session);
                sendError(session, roomId,
                        "Sala llena (máximo " + maxPeersForRoom + " peers)");
                return;
            }

            // ─── Guardar en mapa inverso (para cleanup O(1)) ───
            SESSION_TO_ROOM.put(session, roomId);

            String sessionId = getSessionId(session);
            LOG.log(Level.INFO, "✅ Peer {0} se unió a sala {1} (total: {2} peers, maxPeers: {3}, isCreator: {4})",
                    sessionId, roomId, room.size(), maxPeersForRoom, isCreator);

            // ─── Enviar ROOM_INFO al peer que acaba de unirse ───
            // Le informamos si es creador, maxPeers de la sala, y cuántos peers hay
            try {
                String roomInfo = JSON.writeValueAsString(
                    RoomInfoMessage.create(roomId, maxPeersForRoom, room.size(), isCreator));
                session.send(roomInfo, true);
            } catch (Exception e) {
                LOG.log(Level.WARNING, "⚠️ Error enviando ROOM_INFO: {0}", e.getMessage());
            }

            // ─── Notificar al NUEVO peer de los peers que ya estaban ───
            // Esto es importante para que el frontend sepa que ya hay otros peers
            for (WsSession existingPeer : room) {
                if (existingPeer != session) {
                    String existingPeerId = getSessionId(existingPeer);
                    try {
                        String msg = JSON.writeValueAsString(
                            ServerMessage.peerJoined(roomId, existingPeerId));
                        session.send(msg, true);
                    } catch (Exception e) {
                        LOG.log(Level.WARNING, "⚠️ Error notificando peer existente: {0}",
                                e.getMessage());
                    }
                }
            }

            // ─── Notificar a otros peers que hay un nuevo peer ───
            // Enviamos PEER_JOINED a todos los demás en la sala
            notifyPeers(room, session, ServerMessage.peerJoined(roomId, sessionId));
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * handleForward: Reenvía OFFER/ANSWER/CANDIDATE a otros peers
         * ─────────────────────────────────────────────────────────────────────
         *
         * IMPORTANTE: Este método NO parsea el payload (SDP, ICE candidate).
         * Simplemente reenvía el mensaje original tal cual.
         *
         * ¿Por qué?
         * 1. Ahorra CPU (no deserializamos/serializamos el SDP complejo)
         * 2. Evita problemas de compatibilidad (el SDP puede tener campos nuevos)
         * 3. El servidor no necesita entender el contenido, solo enrutarlo
         *
         * @param session La sesión que envía
         * @param envelope El mensaje parseado (solo usamos type y roomId)
         * @param originalMessage El mensaje original sin modificar
         */
        private void handleForward(WsSession session, SignalingEnvelope envelope,
                                   String originalMessage) {
            String roomId = envelope.roomId();

            // ─── Validación: roomId requerido ───
            if (roomId == null || roomId.isBlank()) {
                sendError(session, null, "Falta 'roomId' para " + envelope.type());
                return;
            }

            // ─── Validación: debe estar en esa sala ───
            String senderRoom = SESSION_TO_ROOM.get(session);
            if (!roomId.equals(senderRoom)) {
                sendError(session, roomId, "No eres miembro de la sala: " + roomId);
                return;
            }

            // ─── Obtener la sala ───
            Set<WsSession> room = ROOMS.get(roomId);
            if (room == null || room.isEmpty()) {
                sendError(session, roomId, "Sala no encontrada o vacía");
                return;
            }

            // ─── Reenviar a todos los demás peers ───
            int forwarded = 0;
            for (WsSession peer : room) {
                // No enviamos al remitente (sería un eco)
                if (peer != session) {
                    try {
                        // Enviamos el mensaje ORIGINAL, sin re-serializar
                        // true = es el último fragmento
                        peer.send(originalMessage, true);
                        forwarded++;
                    } catch (Exception e) {
                        LOG.log(Level.WARNING, "⚠️ Error al reenviar a peer: {0}",
                                e.getMessage());
                    }
                }
            }

            LOG.log(Level.DEBUG, "📨 {0} reenviado a {1} peer(s) en sala {2}",
                    envelope.type(), forwarded, roomId);
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * handleLeave: Procesa solicitud explícita de salir
         * ─────────────────────────────────────────────────────────────────────
         *
         * El cliente puede enviar LEAVE antes de cerrar la conexión.
         * También se llama implícitamente cuando la conexión se cierra.
         */
        private void handleLeave(WsSession session, SignalingEnvelope envelope) {
            cleanupSession(session);
            LOG.log(Level.INFO, "👋 Peer {0} solicitó salir", getSessionId(session));
        }

        // ═══════════════════════════════════════════════════════════════════════
        //                      MÉTODOS AUXILIARES
        // ═══════════════════════════════════════════════════════════════════════

        /**
         * ─────────────────────────────────────────────────────────────────────
         * cleanupSession: Limpia una sesión de todas las estructuras
         * ─────────────────────────────────────────────────────────────────────
         *
         * Se llama cuando:
         * - El cliente desconecta (onClose)
         * - Hay un error (onError)
         * - El cliente envía LEAVE
         *
         * Gracias al mapa inverso (SESSION_TO_ROOM), esta operación es O(1).
         * Sin él, tendríamos que iterar por todas las salas buscando la sesión.
         */
        private void cleanupSession(WsSession session) {
            // ─── Obtener y eliminar de mapa inverso ───
            // remove() devuelve el valor eliminado, o null si no existía
            String roomId = SESSION_TO_ROOM.remove(session);
            String sessionId = SESSION_IDS.remove(session);

            if (roomId != null) {
                // ─── Eliminar de la sala ───
                Set<WsSession> room = ROOMS.get(roomId);
                if (room != null) {
                    room.remove(session);

                    // ─── Notificar a los peers restantes ───
                    if (!room.isEmpty()) {
                        notifyPeers(room, session,
                                ServerMessage.peerLeft(roomId, sessionId));
                    }

                    // ─── Limpiar salas vacías ───
                    // remove(key, value) es atómico: solo elimina si el valor coincide
                    // Esto evita race conditions si alguien se une mientras limpiamos
                    if (room.isEmpty()) {
                        ROOMS.remove(roomId, room);
                        ROOM_MAX_PEERS.remove(roomId);  // Limpiar configuración de maxPeers
                        LOG.log(Level.DEBUG, "🗑️ Sala {0} eliminada (vacía)", roomId);
                    }
                }

                LOG.log(Level.INFO, "🚪 Peer {0} salió de sala {1}", sessionId, roomId);
            }
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * notifyPeers: Envía un mensaje a todos los peers de una sala
         * ─────────────────────────────────────────────────────────────────────
         *
         * @param room Conjunto de sesiones en la sala
         * @param exclude Sesión a excluir (normalmente el remitente)
         * @param message Mensaje a enviar
         */
        private void notifyPeers(Set<WsSession> room, WsSession exclude,
                                 ServerMessage message) {
            // Serializar mensaje a JSON
            String json;
            try {
                json = JSON.writeValueAsString(message);
            } catch (JsonProcessingException e) {
                LOG.log(Level.WARNING, "⚠️ Error serializando notificación: {0}",
                        e.getMessage());
                return;
            }

            // Enviar a todos excepto 'exclude'
            for (WsSession peer : room) {
                if (peer != exclude) {
                    try {
                        peer.send(json, true);
                    } catch (Exception e) {
                        LOG.log(Level.WARNING, "⚠️ Error notificando a peer: {0}",
                                e.getMessage());
                    }
                }
            }
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * sendError: Envía un mensaje de error al cliente
         * ─────────────────────────────────────────────────────────────────────
         */
        private void sendError(WsSession session, String roomId, String message) {
            try {
                String json = JSON.writeValueAsString(ServerMessage.error(roomId, message));
                session.send(json, true);
                LOG.log(Level.DEBUG, "❌ Error enviado a {0}: {1}",
                        getSessionId(session), message);
            } catch (Exception e) {
                LOG.log(Level.WARNING, "⚠️ Error enviando error (meta-error): {0}",
                        e.getMessage());
            }
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * generateSessionId: Genera un ID único para una sesión
         * ─────────────────────────────────────────────────────────────────────
         *
         * Combinamos:
         * - identityHashCode: Hash único del objeto en memoria
         * - nanoTime: Timestamp de alta precisión
         *
         * Resultado: "peer-a1b2c3d4-e5f6"
         */
        private String generateSessionId(WsSession session) {
            return "peer-" + Integer.toHexString(System.identityHashCode(session))
                   + "-" + Long.toHexString(System.nanoTime() & 0xFFFFL);
        }

        /**
         * ─────────────────────────────────────────────────────────────────────
         * getSessionId: Obtiene el ID de una sesión
         * ─────────────────────────────────────────────────────────────────────
         */
        private String getSessionId(WsSession session) {
            return SESSION_IDS.getOrDefault(session, "unknown");
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    //                         MÉTODO MAIN
    // ═══════════════════════════════════════════════════════════════════════════
    //
    // Punto de entrada de la aplicación.
    // Aquí configuramos y arrancamos el servidor Helidon.
    // ═══════════════════════════════════════════════════════════════════════════

    /** Timestamp de inicio (para calcular uptime) */
    private static final long START_TIME = System.currentTimeMillis();

    /**
     * Método principal: arranca el servidor.
     *
     * @param args Argumentos de línea de comandos (no usados)
     */
    public static void main(String[] args) {
        // Mostrar banner de bienvenida
        printBanner();

        // ─────────────────────────────────────────────────────────────────────
        // Crear y arrancar el servidor
        // ─────────────────────────────────────────────────────────────────────
        // WebServer.builder() crea un builder para configurar el servidor.
        // - port(): Puerto donde escuchar
        // - routing(): Añade rutas HTTP
        // - addRouting(): Añade routing WebSocket
        // - build(): Crea el servidor
        // - start(): Lo arranca

        WebServer server = WebServer.builder()
                .port(SERVER_PORT)
                // ─────────────────────────────────────────────────────────────
                // Rutas HTTP (health checks, stats)
                // ─────────────────────────────────────────────────────────────
                .routing(routing -> routing
                        // Health check: Kubernetes/Docker usan esto para verificar que vive
                        .get("/health", (req, res) -> res.send("OK"))
                        .get("/health/live", (req, res) -> res.send("LIVE"))
                        .get("/health/ready", (req, res) -> res.send("READY"))

                        // Stats: Información sobre el estado del servidor
                        .get("/stats", (req, res) -> {
                            String stats = String.format(
                                """
                                {
                                    "rooms": %d,
                                    "activeSessions": %d,
                                    "maxPeersPerRoom": %d,
                                    "uptimeMs": %d
                                }
                                """,
                                ROOMS.size(),
                                SESSION_TO_ROOM.size(),
                                MAX_PEERS_PER_ROOM,
                                System.currentTimeMillis() - START_TIME
                            );
                            res.header(io.helidon.http.HeaderNames.CONTENT_TYPE, "application/json");
                            res.header(io.helidon.http.HeaderNames.ACCESS_CONTROL_ALLOW_ORIGIN, "*");
                            res.send(stats);
                        })

                        // API: Información de una sala específica
                        .get("/api/room/{roomId}", (req, res) -> {
                            String roomId = req.path().pathParameters().get("roomId");
                            Set<WsSession> room = ROOMS.get(roomId);

                            // Headers CORS
                            res.header(io.helidon.http.HeaderNames.CONTENT_TYPE, "application/json");
                            res.header(io.helidon.http.HeaderNames.ACCESS_CONTROL_ALLOW_ORIGIN, "*");

                            if (room == null) {
                                // Sala no existe
                                String response = String.format(
                                    """
                                    {
                                        "exists": false,
                                        "roomId": "%s",
                                        "currentPeers": 0,
                                        "maxPeers": %d
                                    }
                                    """,
                                    roomId,
                                    MAX_PEERS_PER_ROOM
                                );
                                res.send(response);
                            } else {
                                // Sala existe
                                int maxPeers = ROOM_MAX_PEERS.getOrDefault(roomId, MAX_PEERS_PER_ROOM);
                                String response = String.format(
                                    """
                                    {
                                        "exists": true,
                                        "roomId": "%s",
                                        "currentPeers": %d,
                                        "maxPeers": %d,
                                        "isFull": %b
                                    }
                                    """,
                                    roomId,
                                    room.size(),
                                    maxPeers,
                                    room.size() >= maxPeers
                                );
                                res.send(response);
                            }
                        })

                        // API: Listar todas las salas
                        .get("/api/rooms", (req, res) -> {
                            StringBuilder sb = new StringBuilder("[");
                            boolean first = true;
                            for (var entry : ROOMS.entrySet()) {
                                if (!first) sb.append(",");
                                first = false;
                                String roomId = entry.getKey();
                                int currentPeers = entry.getValue().size();
                                int maxPeers = ROOM_MAX_PEERS.getOrDefault(roomId, MAX_PEERS_PER_ROOM);
                                sb.append(String.format(
                                    """
                                    {"roomId":"%s","currentPeers":%d,"maxPeers":%d,"isFull":%b}""",
                                    roomId, currentPeers, maxPeers, currentPeers >= maxPeers
                                ));
                            }
                            sb.append("]");
                            res.header(io.helidon.http.HeaderNames.CONTENT_TYPE, "application/json");
                            res.header(io.helidon.http.HeaderNames.ACCESS_CONTROL_ALLOW_ORIGIN, "*");
                            res.send(sb.toString());
                        })
                )
                // ─────────────────────────────────────────────────────────────
                // Rutas WebSocket - usar el builder directamente
                // ─────────────────────────────────────────────────────────────
                .addRouting(WsRouting.builder()
                        .endpoint("/ws/signaling", new SignalingListener()))
                .build()
                .start();

        // ─────────────────────────────────────────────────────────────────────
        // Mensajes de inicio
        // ─────────────────────────────────────────────────────────────────────
        LOG.log(Level.INFO, "🚀 Servidor iniciado en puerto {0}", server.port());
        LOG.log(Level.INFO, "📡 WebSocket: ws://localhost:{0}/ws/signaling", server.port());
        LOG.log(Level.INFO, "❤️  Health: http://localhost:{0}/health", server.port());
        LOG.log(Level.INFO, "📊 Stats: http://localhost:{0}/stats", server.port());
    }

    /**
     * Imprime el banner de bienvenida.
     */
    private static void printBanner() {
        System.out.println("""
            
            ╔═══════════════════════════════════════════════════════════════╗
            ║     P2P SIGNALING SERVER - Ultra Low Latency Edition          ║
            ║═══════════════════════════════════════════════════════════════║
            ║  Runtime: Java 25 + Virtual Threads + ZGC Generational        ║
            ║  Framework: Helidon 4 Níma (Blocking I/O, No Netty)           ║
            ║  Protocol: WebSocket + JSON (Payload Agnostic)                ║
            ╚═══════════════════════════════════════════════════════════════╝
            """);
    }
}

