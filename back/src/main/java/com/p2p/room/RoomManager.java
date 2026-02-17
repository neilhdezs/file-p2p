package com.p2p.room;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.p2p.model.TransferProgressData;
import com.p2p.security.SecurityUtils;
import com.p2p.sse.SseBroadcaster;

import io.helidon.websocket.WsSession;

import java.lang.System.Logger;
import java.lang.System.Logger.Level;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * Gestión centralizada de estado de las rooms.
 *
 * Todas las estructuras de datos son lock-free (ConcurrentHashMap /
 * CopyOnWriteArraySet)
 * para mantener baja latencia y alto throughput con Virtual Threads.
 *
 * Principios:
 * - Rooms son efímeras: mueren al quedarse sin peers
 * - Passwords se mantienen hasheadas (SHA-256) en memoria
 * - Tokens son de un solo uso (consumidos al conectar por WebSocket)
 * - El cleanup de sessions es O(1) gracias al mapa inverso
 */
public final class RoomManager {

    private static final Logger LOG = System.getLogger(RoomManager.class.getName());
    private static final int DEFAULT_MAX_PEERS = Integer.getInteger("room.max.peers", 2);

    // ═══════════════════════════════════════════════════════════════════════════
    // CONCURRENT STATE — all lock-free for low latency
    // ═══════════════════════════════════════════════════════════════════════════

    /** roomId → set of WebSocket sessions */
    private static final ConcurrentHashMap<String, Set<WsSession>> ROOMS = new ConcurrentHashMap<>();

    /** roomId → max peers */
    private static final ConcurrentHashMap<String, Integer> ROOM_MAX_PEERS = new ConcurrentHashMap<>();

    /** session → roomId (reverse map for O(1) cleanup) */
    private static final ConcurrentHashMap<WsSession, String> SESSION_TO_ROOM = new ConcurrentHashMap<>();

    /** session → human-readable ID */
    private static final ConcurrentHashMap<WsSession, String> SESSION_IDS = new ConcurrentHashMap<>();

    /** roomId → SHA-256 password hash */
    private static final ConcurrentHashMap<String, String> ROOM_PASSWORDS = new ConcurrentHashMap<>();

    /** roomId → set of valid one-time tokens */
    private static final ConcurrentHashMap<String, Set<String>> ROOM_TOKENS = new ConcurrentHashMap<>();

    /** roomId → (peerId → transfer progress) */
    private static final ConcurrentHashMap<String, ConcurrentHashMap<String, TransferProgressData>> ROOM_TRANSFERS = new ConcurrentHashMap<>();

    /** roomId → creation timestamp */
    private static final ConcurrentHashMap<String, Long> ROOM_CREATED_AT = new ConcurrentHashMap<>();

    private RoomManager() {
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // ROOM LIFECYCLE (API-driven)
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Creates a new room via API.
     * 
     * @return token for the creator, or null if room already exists
     */
    public static String createRoom(String roomId, String password, Integer maxPeers) {
        if (ROOMS.containsKey(roomId))
            return null;

        int peers = DEFAULT_MAX_PEERS;
        if (maxPeers != null && maxPeers > 0 && maxPeers <= 100) {
            peers = maxPeers;
        }

        ROOMS.put(roomId, new CopyOnWriteArraySet<>());
        ROOM_MAX_PEERS.put(roomId, peers);
        ROOM_PASSWORDS.put(roomId, SecurityUtils.hashPassword(password));
        ROOM_TOKENS.put(roomId, ConcurrentHashMap.newKeySet());
        ROOM_CREATED_AT.put(roomId, System.currentTimeMillis());

        String token = SecurityUtils.generateToken();
        ROOM_TOKENS.get(roomId).add(token);

        LOG.log(Level.INFO, "🏠 Sala creada: {0} (maxPeers: {1})", roomId, peers);
        broadcastRoomUpdate();

        return token;
    }

    /**
     * Validates password and generates a one-time token for WebSocket JOIN.
     * 
     * @return token string, or null if auth failed
     */
    public static String authenticateAndGenerateToken(String roomId, String password) {
        String passwordHash = ROOM_PASSWORDS.get(roomId);
        if (passwordHash == null || password == null)
            return null;
        if (!SecurityUtils.verifyPassword(password, passwordHash))
            return null;

        String token = SecurityUtils.generateToken();
        ROOM_TOKENS.computeIfAbsent(roomId, k -> ConcurrentHashMap.newKeySet()).add(token);

        LOG.log(Level.INFO, "🔑 Token generado para sala {0}", roomId);
        return token;
    }

    /**
     * Validates a one-time token. Consumes it on success.
     */
    public static boolean consumeToken(String roomId, String token) {
        if (roomId == null || token == null)
            return false;
        Set<String> tokens = ROOM_TOKENS.get(roomId);
        if (tokens == null)
            return false;
        return tokens.remove(token);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // SESSION MANAGEMENT
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Registers a new WebSocket session with a unique ID.
     */
    public static String registerSession(WsSession session) {
        String sessionId = "peer-" + Integer.toHexString(System.identityHashCode(session))
                + "-" + Long.toHexString(System.nanoTime() & 0xFFFFL);
        SESSION_IDS.put(session, sessionId);
        return sessionId;
    }

    /**
     * Adds a session to a room. Returns true on success.
     */
    public static boolean addSessionToRoom(WsSession session, String roomId) {
        Set<WsSession> room = ROOMS.get(roomId);
        if (room == null)
            return false;

        int maxPeers = ROOM_MAX_PEERS.getOrDefault(roomId, DEFAULT_MAX_PEERS);
        if (room.size() >= maxPeers)
            return false;

        boolean added = room.add(session);
        if (!added)
            return false;

        // Post-add race condition check
        if (room.size() > maxPeers) {
            room.remove(session);
            return false;
        }

        SESSION_TO_ROOM.put(session, roomId);
        broadcastRoomUpdate();
        return true;
    }

    /**
     * Cleans up a session from all structures. Called on disconnect/leave/error.
     * Returns the roomId the session was in, or null.
     */
    public static String cleanupSession(WsSession session) {
        String roomId = SESSION_TO_ROOM.remove(session);
        String sessionId = SESSION_IDS.remove(session);

        if (roomId != null) {
            Set<WsSession> room = ROOMS.get(roomId);
            if (room != null) {
                room.remove(session);

                // Destroy room if empty
                if (room.isEmpty()) {
                    ROOMS.remove(roomId, room);
                    ROOM_MAX_PEERS.remove(roomId);
                    ROOM_PASSWORDS.remove(roomId);
                    ROOM_TOKENS.remove(roomId);
                    ROOM_TRANSFERS.remove(roomId);
                    ROOM_CREATED_AT.remove(roomId);
                    LOG.log(Level.INFO, "🗑️ Sala {0} eliminada (sin peers)", roomId);
                }
            }

            // Clean transfer progress for this peer
            var transfers = ROOM_TRANSFERS.get(roomId);
            if (transfers != null) {
                transfers.remove(sessionId);
            }

            LOG.log(Level.INFO, "🚪 Peer {0} salió de sala {1}", sessionId, roomId);
            broadcastRoomUpdate();
        }

        return roomId;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // TRANSFER PROGRESS
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Updates transfer progress for a peer. Broadcasts to dashboard via SSE.
     */
    public static void updateTransferProgress(String roomId, String peerId,
            TransferProgressData progress, ObjectMapper json) {
        ROOM_TRANSFERS.computeIfAbsent(roomId, k -> new ConcurrentHashMap<>())
                .put(peerId, progress);

        // If 100%, schedule cleanup after a short delay
        if (progress.percent() >= 100.0) {
            Thread.startVirtualThread(() -> {
                try {
                    Thread.sleep(5000);
                } catch (InterruptedException ignored) {
                }
                var transfers = ROOM_TRANSFERS.get(roomId);
                if (transfers != null) {
                    transfers.remove(peerId);
                    if (transfers.isEmpty())
                        ROOM_TRANSFERS.remove(roomId);
                }
                broadcastTransferProgress(roomId, json);
            });
        }

        broadcastTransferProgress(roomId, json);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // QUERIES
    // ═══════════════════════════════════════════════════════════════════════════

    public static boolean roomExists(String roomId) {
        return ROOMS.containsKey(roomId);
    }

    public static Set<WsSession> getRoom(String roomId) {
        return ROOMS.get(roomId);
    }

    public static int getMaxPeers(String roomId) {
        return ROOM_MAX_PEERS.getOrDefault(roomId, DEFAULT_MAX_PEERS);
    }

    public static int getDefaultMaxPeers() {
        return DEFAULT_MAX_PEERS;
    }

    public static String getSessionId(WsSession session) {
        return SESSION_IDS.getOrDefault(session, "unknown");
    }

    public static String getSessionRoom(WsSession session) {
        return SESSION_TO_ROOM.get(session);
    }

    public static int totalRooms() {
        return ROOMS.size();
    }

    public static int totalActiveSessions() {
        return SESSION_TO_ROOM.size();
    }

    public static long getRoomCreatedAt(String roomId) {
        return ROOM_CREATED_AT.getOrDefault(roomId, 0L);
    }

    public static ConcurrentHashMap<String, TransferProgressData> getRoomTransfers(String roomId) {
        return ROOM_TRANSFERS.get(roomId);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // JSON BUILDERS
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Builds JSON array of all rooms, optionally filtering by search term.
     */
    public static String buildRoomsJson(String search, ObjectMapper json) {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        for (var entry : ROOMS.entrySet()) {
            String roomId = entry.getKey();
            if (search != null && !search.isBlank()
                    && !roomId.toLowerCase().contains(search.toLowerCase())) {
                continue;
            }
            if (!first)
                sb.append(",");
            first = false;

            int currentPeers = entry.getValue().size();
            int maxPeers = ROOM_MAX_PEERS.getOrDefault(roomId, DEFAULT_MAX_PEERS);
            long createdAt = ROOM_CREATED_AT.getOrDefault(roomId, 0L);

            ConcurrentHashMap<String, TransferProgressData> transfers = ROOM_TRANSFERS.get(roomId);
            String transfersJson = "[]";
            if (transfers != null && !transfers.isEmpty()) {
                try {
                    transfersJson = json.writeValueAsString(transfers.values());
                } catch (Exception e) {
                    transfersJson = "[]";
                }
            }

            sb.append(String.format(
                    """
                            {"roomId":"%s","currentPeers":%d,"maxPeers":%d,"isFull":%b,"createdAt":%d,"transfers":%s}""",
                    roomId, currentPeers, maxPeers, currentPeers >= maxPeers, createdAt, transfersJson));
        }
        sb.append("]");
        return sb.toString();
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // SSE BROADCASTING (internal)
    // ═══════════════════════════════════════════════════════════════════════════

    // We use a shared ObjectMapper for SSE broadcasting to avoid creating new
    // instances
    private static volatile ObjectMapper sharedMapper;

    public static void setSharedMapper(ObjectMapper mapper) {
        sharedMapper = mapper;
    }

    private static void broadcastRoomUpdate() {
        if (sharedMapper == null)
            return;
        try {
            String roomsJson = buildRoomsJson(null, sharedMapper);
            SseBroadcaster.broadcast("rooms", roomsJson);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Error broadcasting room update: {0}", e.getMessage());
        }
    }

    private static void broadcastTransferProgress(String roomId, ObjectMapper json) {
        ConcurrentHashMap<String, TransferProgressData> transfers = ROOM_TRANSFERS.get(roomId);
        if (transfers == null)
            return;
        try {
            String data = json.writeValueAsString(Map.of("roomId", roomId, "transfers", transfers));
            SseBroadcaster.broadcast("transfer", data);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Error broadcasting transfer progress: {0}", e.getMessage());
        }
    }
}
