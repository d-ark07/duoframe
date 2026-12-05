package com.duoframe.config;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.unit.DataSize;

/**
 * Application settings bound from the {@code duoframe.*} namespace.
 *
 * @param storageDir        root folder for photo and strip files (binaries never go into MySQL)
 * @param roomRetention     how long a room and its files are kept before cleanup
 * @param presenceGrace     how long a participant may be without a socket before being shown as offline
 * @param socketIdleTimeout sockets that send nothing (not even a ping) for this long are closed
 * @param maxPhotoSize      upper bound for a single captured photo
 * @param maxStripSize      upper bound for the rendered strip PNG
 * @param allowedOrigins    extra WebSocket origins; same-origin is always allowed
 */
@ConfigurationProperties("duoframe")
public record DuoFrameProperties(
        @DefaultValue("./data/storage") Path storageDir,
        @DefaultValue("48h") Duration roomRetention,
        @DefaultValue("6s") Duration presenceGrace,
        @DefaultValue("75s") Duration socketIdleTimeout,
        @DefaultValue("8MB") DataSize maxPhotoSize,
        @DefaultValue("30MB") DataSize maxStripSize,
        @DefaultValue List<String> allowedOrigins) {
}
