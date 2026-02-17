package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * DTO para la petición REST de unirse a una sala (password validation).
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record JoinRoomRequest(
        @JsonProperty("password") String password) {
}
