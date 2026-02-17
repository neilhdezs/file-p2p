package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Datos de progreso de transferencia de ficheros reportados por los peers.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record TransferProgressData(
        @JsonProperty("fileName") String fileName,
        @JsonProperty("fileSize") long fileSize,
        @JsonProperty("bytesTransferred") long bytesTransferred,
        @JsonProperty("percent") double percent,
        @JsonProperty("direction") String direction,
        @JsonProperty("peerId") String peerId) {
}
