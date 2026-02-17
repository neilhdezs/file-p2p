package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Envoltorio para todos los mensajes de señalización entrantes.
 * El payload se mantiene opaco (Object) para no deserializar SDP/ICE
 * innecesariamente.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record SignalingEnvelope(
        @JsonProperty("type") MessageType type,
        @JsonProperty("roomId") String roomId,
        @JsonProperty("maxPeers") Integer maxPeers,
        @JsonProperty("token") String token,
        @JsonProperty("payload") Object payload) {
}
