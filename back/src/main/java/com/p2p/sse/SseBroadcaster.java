package com.p2p.sse;

import io.helidon.webserver.http.ServerResponse;

import java.io.OutputStream;
import java.lang.System.Logger;
import java.lang.System.Logger.Level;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Gestión de Server-Sent Events (SSE) para actualizaciones en tiempo real al
 * dashboard.
 *
 * Los clientes SSE se registran y reciben eventos de:
 * - Cambios en las rooms (creación, peers, eliminación)
 * - Progreso de transferencias de ficheros
 */
public final class SseBroadcaster {

    private static final Logger LOG = System.getLogger(SseBroadcaster.class.getName());

    private static final CopyOnWriteArrayList<ServerResponse> CLIENTS = new CopyOnWriteArrayList<>();

    private SseBroadcaster() {
    }

    /**
     * Registra un nuevo cliente SSE.
     */
    public static void addClient(ServerResponse client) {
        CLIENTS.add(client);
        LOG.log(Level.INFO, "📡 SSE client connected (total: {0})", CLIENTS.size());
    }

    /**
     * Elimina un cliente SSE.
     */
    public static void removeClient(ServerResponse client) {
        CLIENTS.remove(client);
        LOG.log(Level.INFO, "📡 SSE client disconnected (total: {0})", CLIENTS.size());
    }

    /**
     * Número actual de clientes SSE conectados.
     */
    public static int clientCount() {
        return CLIENTS.size();
    }

    /**
     * Envía un evento SSE a todos los clientes conectados.
     * Clientes muertos se eliminan automáticamente.
     */
    public static void broadcast(String eventType, String data) {
        if (CLIENTS.isEmpty())
            return;

        String sseMessage = "event: " + eventType + "\ndata: " + data + "\n\n";
        byte[] bytes = sseMessage.getBytes(StandardCharsets.UTF_8);

        List<ServerResponse> dead = new ArrayList<>();
        for (ServerResponse client : CLIENTS) {
            try {
                OutputStream os = client.outputStream();
                os.write(bytes);
                os.flush();
            } catch (Exception e) {
                dead.add(client);
            }
        }
        if (!dead.isEmpty()) {
            CLIENTS.removeAll(dead);
        }
    }

    /**
     * Envía un heartbeat a todos los clientes SSE (keep-alive).
     */
    public static void sendHeartbeat(ServerResponse client) {
        try {
            OutputStream os = client.outputStream();
            os.write(": heartbeat\n\n".getBytes(StandardCharsets.UTF_8));
            os.flush();
        } catch (Exception e) {
            removeClient(client);
        }
    }

    /**
     * Verifica si un cliente sigue registrado.
     */
    public static boolean isRegistered(ServerResponse client) {
        return CLIENTS.contains(client);
    }
}
