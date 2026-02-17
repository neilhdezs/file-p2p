package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Información de sala enviada al peer cuando se une exitosamente.
 */
public record RoomInfoMessage(
        @JsonProperty("type") MessageType type,
        @JsonProperty("roomId") String roomId,
        @JsonProperty("peerId") String peerId,
        @JsonProperty("maxPeers") int maxPeers,
        @JsonProperty("currentPeers") int currentPeers,
        @JsonProperty("isCreator") boolean isCreator,
        @JsonProperty("shouldInitiate") boolean shouldInitiate,
        @JsonProperty("message") String message) {
    public static RoomInfoMessage create(String roomId, String peerId, int maxPeers, int currentPeers,
            boolean isCreator) {
        // The joining peer should initiate WebRTC only if someone is already in the
        // room.
        boolean shouldInit = currentPeers >= 2;
        String msg = isCreator ? "Room created. You are the creator." : "You have joined an existing room.";
        return new RoomInfoMessage(MessageType.ROOM_INFO, roomId, peerId, maxPeers, currentPeers, isCreator, shouldInit,
                msg);
    }
}
