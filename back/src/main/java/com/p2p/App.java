package com.p2p;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.module.blackbird.BlackbirdModule;
import com.p2p.api.RoomApi;
import com.p2p.room.RoomManager;
import com.p2p.ws.SignalingListener;

import io.helidon.http.Method;
import io.helidon.webserver.WebServer;
import io.helidon.webserver.websocket.WsRouting;

import java.lang.System.Logger;
import java.lang.System.Logger.Level;

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * P2P SIGNALING SERVER — Entry Point
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Slim bootstrap class. All logic is delegated to:
 * - RoomApi → REST endpoints
 * - SignalingListener → WebSocket handling
 * - RoomManager → Room state management
 * - SecurityUtils → Password hashing & tokens
 * - SseBroadcaster → Dashboard live updates
 *
 * Optimizaciones:
 * - Virtual Threads (Java 21+) — one per WebSocket connection
 * - ZGC Generational — sub-millisecond GC pauses
 * - Lock-free data structures — no blocking on reads
 * - Payload-agnostic forwarding — SDP/ICE never inspected (privacy + speed)
 * - Jackson Blackbird — bytecode generation, no reflection
 */
public final class App {

        private static final Logger LOG = System.getLogger(App.class.getName());
        private static final int SERVER_PORT = Integer.getInteger("server.port", 8080);

        public static void main(String[] args) {
                printBanner();

                // Shared ObjectMapper (thread-safe, Blackbird-optimized)
                ObjectMapper json = new ObjectMapper();
                json.registerModule(new BlackbirdModule());

                // Initialize shared mapper for SSE broadcasting
                RoomManager.setSharedMapper(json);

                // Create handlers
                RoomApi api = new RoomApi(json);
                SignalingListener wsListener = new SignalingListener(json);

                // Build and start server
                WebServer server = WebServer.builder()
                                .port(SERVER_PORT)
                                .routing(routing -> routing
                                                // Health checks
                                                .get("/health", (req, res) -> res.send("OK"))
                                                .get("/health/live", (req, res) -> res.send("LIVE"))
                                                .get("/health/ready", (req, res) -> res.send("READY"))

                                                // Stats
                                                .get("/stats", api::stats)

                                                // CORS preflight
                                                .route(Method.OPTIONS, "/api/*", api::handleCors)

                                                // Room API
                                                .post("/api/rooms", api::createRoom)
                                                .get("/api/rooms/events", api::sseEvents)
                                                .post("/api/rooms/{roomId}/join", api::joinRoom)
                                                .get("/api/rooms/{roomId}", api::getRoom)
                                                .get("/api/rooms", api::listRooms))
                                // WebSocket signaling
                                .addRouting(WsRouting.builder()
                                                .endpoint("/ws/signaling", wsListener))
                                .build()
                                .start();

                LOG.log(Level.INFO, "🚀 Servidor iniciado en puerto {0}", server.port());
                LOG.log(Level.INFO, "📡 WebSocket: ws://localhost:{0}/ws/signaling", server.port());
                LOG.log(Level.INFO, "❤️  Health: http://localhost:{0}/health", server.port());
                LOG.log(Level.INFO, "📊 Stats: http://localhost:{0}/stats", server.port());
                LOG.log(Level.INFO, "🏠 API Rooms: http://localhost:{0}/api/rooms", server.port());
                LOG.log(Level.INFO, "📡 SSE Events: http://localhost:{0}/api/rooms/events", server.port());
        }

        private static void printBanner() {
                System.out.println("""

                                ╔═══════════════════════════════════════════════════════════════╗
                                ║     P2P SIGNALING SERVER - API-Driven Edition                 ║
                                ║═══════════════════════════════════════════════════════════════║
                                ║  Runtime: Java 25 + Virtual Threads + ZGC Generational        ║
                                ║  Framework: Helidon 4 Níma (Blocking I/O, No Netty)           ║
                                ║  Features: Password Rooms, Token Auth, SSE Dashboard          ║
                                ╚═══════════════════════════════════════════════════════════════╝
                                """);
        }
}
