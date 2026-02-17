package com.p2p.model;

/**
 * Tipos de mensajes del protocolo de señalización.
 */
public enum MessageType {
    // Client → Server
    JOIN,
    OFFER,
    ANSWER,
    CANDIDATE,
    LEAVE,
    TRANSFER_PROGRESS,

    // Server → Client
    ERROR,
    ROOM_INFO,
    PEER_JOINED,
    PEER_LEFT
}
