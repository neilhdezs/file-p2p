package com.p2p.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.p2p.model.*;
import com.p2p.room.RoomManager;
import com.p2p.sse.SseBroadcaster;

import io.helidon.http.HeaderNames;
import io.helidon.webserver.http.ServerRequest;
import io.helidon.webserver.http.ServerResponse;

import java.io.OutputStream;
import java.lang.System.Logger;
import java.lang.System.Logger.Level;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * REST API endpoints para gestión de rooms.
 *
 * Todos los endpoints son stateless y delegan a RoomManager.
 * CORS habilitado para todos los orígenes (configurar en producción).
 */
public final class RoomApi {

    private static final Logger LOG = System.getLogger(RoomApi.class.getName());

    private final ObjectMapper json;

    public RoomApi(ObjectMapper json) {
        this.json = json;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // CORS + RESPONSE HELPERS
    // ═══════════════════════════════════════════════════════════════════════════

    private void setCorsHeaders(ServerResponse res) {
        res.header(HeaderNames.ACCESS_CONTROL_ALLOW_ORIGIN, "*");
        res.header(HeaderNames.ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS");
        res.header(HeaderNames.ACCESS_CONTROL_ALLOW_HEADERS, "Content-Type");
    }

    private void sendJson(ServerResponse res, String body) {
        res.header(HeaderNames.CONTENT_TYPE, "application/json");
        setCorsHeaders(res);
        res.send(body);
    }

    private void sendJsonStatus(ServerResponse res, int status, String body) {
        res.status(status);
        sendJson(res, body);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // ENDPOINTS
    // ═══════════════════════════════════════════════════════════════════════════

    /** OPTIONS /api/* — CORS preflight */
    public void handleCors(ServerRequest req, ServerResponse res) {
        setCorsHeaders(res);
        res.status(204);
        res.send();
    }

    /** POST /api/rooms — Create a new room with password */
    public void createRoom(ServerRequest req, ServerResponse res) {
        try {
            String body = req.content().as(String.class);
            CreateRoomRequest request = json.readValue(body, CreateRoomRequest.class);

            if (request.password() == null || request.password().isBlank()) {
                sendJsonStatus(res, 400, "{\"error\":\"El campo 'password' es obligatorio\"}");
                return;
            }

            String roomId = (request.roomId() != null && !request.roomId().isBlank())
                    ? request.roomId()
                    : "room-" + Long.toHexString(System.nanoTime()).substring(0, 8);

            String token = RoomManager.createRoom(roomId, request.password(), request.maxPeers());
            if (token == null) {
                sendJsonStatus(res, 409,
                        String.format("{\"error\":\"La sala '%s' ya existe\"}", roomId));
                return;
            }

            int maxPeers = RoomManager.getMaxPeers(roomId);
            String response = String.format(
                    """
                            {"roomId":"%s","maxPeers":%d,"token":"%s","message":"Sala creada exitosamente"}""",
                    roomId, maxPeers, token);
            sendJsonStatus(res, 201, response);

        } catch (JsonProcessingException e) {
            sendJsonStatus(res, 400, "{\"error\":\"JSON inválido\"}");
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Error creating room: {0}", e.getMessage());
            sendJsonStatus(res, 500, "{\"error\":\"Error interno del servidor\"}");
        }
    }

    /** POST /api/rooms/{roomId}/join — Validate password, return token */
    public void joinRoom(ServerRequest req, ServerResponse res) {
        try {
            String roomId = req.path().pathParameters().get("roomId");
            String body = req.content().as(String.class);
            JoinRoomRequest request = json.readValue(body, JoinRoomRequest.class);

            if (!RoomManager.roomExists(roomId)) {
                sendJsonStatus(res, 404,
                        String.format("{\"error\":\"La sala '%s' no existe\"}", roomId));
                return;
            }

            String token = RoomManager.authenticateAndGenerateToken(roomId, request.password());
            if (token == null) {
                sendJsonStatus(res, 401, "{\"error\":\"Password incorrecta\"}");
                return;
            }

            // Check capacity
            Set<io.helidon.websocket.WsSession> room = RoomManager.getRoom(roomId);
            int maxPeers = RoomManager.getMaxPeers(roomId);
            int currentPeers = room != null ? room.size() : 0;

            if (currentPeers >= maxPeers) {
                sendJsonStatus(res, 409,
                        String.format("{\"error\":\"Sala llena (%d/%d peers)\"}", currentPeers, maxPeers));
                return;
            }

            String response = String.format(
                    """
                            {"roomId":"%s","token":"%s","currentPeers":%d,"maxPeers":%d}""",
                    roomId, token, currentPeers, maxPeers);
            sendJson(res, response);

        } catch (JsonProcessingException e) {
            sendJsonStatus(res, 400, "{\"error\":\"JSON inválido\"}");
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Error joining room: {0}", e.getMessage());
            sendJsonStatus(res, 500, "{\"error\":\"Error interno del servidor\"}");
        }
    }

    /** GET /api/rooms — List all rooms (optional ?search= filter) */
    public void listRooms(ServerRequest req, ServerResponse res) {
        String search = req.query().first("search").orElse(null);
        String body = RoomManager.buildRoomsJson(search, json);
        sendJson(res, body);
    }

    /** GET /api/rooms/{roomId} — Get room info */
    public void getRoom(ServerRequest req, ServerResponse res) {
        String roomId = req.path().pathParameters().get("roomId");
        Set<io.helidon.websocket.WsSession> room = RoomManager.getRoom(roomId);

        if (room == null) {
            sendJson(res, String.format(
                    """
                            {"exists":false,"roomId":"%s","currentPeers":0,"maxPeers":%d}""",
                    roomId, RoomManager.getDefaultMaxPeers()));
        } else {
            int maxPeers = RoomManager.getMaxPeers(roomId);
            long createdAt = RoomManager.getRoomCreatedAt(roomId);

            ConcurrentHashMap<String, TransferProgressData> transfers = RoomManager.getRoomTransfers(roomId);
            String transfersJson = "[]";
            if (transfers != null && !transfers.isEmpty()) {
                try {
                    transfersJson = json.writeValueAsString(transfers.values());
                } catch (Exception ignored) {
                }
            }

            sendJson(res, String.format(
                    """
                            {"exists":true,"roomId":"%s","currentPeers":%d,"maxPeers":%d,"isFull":%b,"createdAt":%d,"transfers":%s}""",
                    roomId, room.size(), maxPeers, room.size() >= maxPeers, createdAt, transfersJson));
        }
    }

    /** GET /api/rooms/events — SSE stream for live dashboard updates */
    public void sseEvents(ServerRequest req, ServerResponse res) {
        res.header(HeaderNames.CONTENT_TYPE, "text/event-stream");
        res.header("Cache-Control", "no-cache");
        res.header("Connection", "keep-alive");
        setCorsHeaders(res);

        try {
            OutputStream os = res.outputStream();

            // Send initial state
            String roomsJson = RoomManager.buildRoomsJson(null, json);
            String initialEvent = "event: rooms\ndata: " + roomsJson + "\n\n";
            os.write(initialEvent.getBytes(StandardCharsets.UTF_8));
            os.flush();

            // Register for future updates
            SseBroadcaster.addClient(res);

            // Heartbeat in virtual thread
            Thread.startVirtualThread(() -> {
                try {
                    while (SseBroadcaster.isRegistered(res)) {
                        Thread.sleep(15000);
                        SseBroadcaster.sendHeartbeat(res);
                    }
                } catch (InterruptedException ignored) {
                } finally {
                    SseBroadcaster.removeClient(res);
                }
            });

        } catch (Exception e) {
            LOG.log(Level.WARNING, "Error in SSE handler: {0}", e.getMessage());
            SseBroadcaster.removeClient(res);
        }
    }

    /** GET /stats — Server metrics */
    public void stats(ServerRequest req, ServerResponse res) {
        long uptime = System.currentTimeMillis() - startTime;
        String stats = String.format(
                """
                        {"rooms":%d,"activeSessions":%d,"maxPeersPerRoom":%d,"uptimeMs":%d,"sseClients":%d}""",
                RoomManager.totalRooms(),
                RoomManager.totalActiveSessions(),
                RoomManager.getDefaultMaxPeers(),
                uptime,
                SseBroadcaster.clientCount());
        sendJson(res, stats);
    }

    private final long startTime = System.currentTimeMillis();
}
