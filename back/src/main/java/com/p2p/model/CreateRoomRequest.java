package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * DTO para la petición REST de creación de sala.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CreateRoomRequest(
        @JsonProperty("roomId") String roomId,
        @JsonProperty("password") String password,
        @JsonProperty("maxPeers") Integer maxPeers) {
}
