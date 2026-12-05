package com.duoframe.service;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Comparator;
import java.util.stream.Stream;

import com.duoframe.config.DuoFrameProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Stores image files on the local file system under {@code duoframe.storage-dir}. MySQL only keeps the storage key.
 * Keys are always built by the server, but are still resolved defensively against path traversal.
 */
@Service
public class FileStorageService {

    private static final Logger log = LoggerFactory.getLogger(FileStorageService.class);

    private final Path root;

    public FileStorageService(DuoFrameProperties properties) {
        this.root = properties.storageDir().toAbsolutePath().normalize();
        try {
            Files.createDirectories(root);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot create storage directory " + root, e);
        }
        log.info("Photo storage directory: {}", root);
    }

    public static String photoKey(String roomCode, String role, int slot, String suffix, String extension) {
        return "rooms/%s/%s/slot-%d-%s.%s".formatted(roomCode, role, slot, suffix, extension);
    }

    public static String stripKey(String roomCode, int version, String extension) {
        return "rooms/%s/strip/strip-v%d.%s".formatted(roomCode, version, extension);
    }

    public static String roomPrefix(String roomCode) {
        return "rooms/" + roomCode;
    }

    /** Writes the file atomically (temp file + move) so readers never see a partial image. */
    public void write(String key, byte[] content) {
        Path target = resolve(key);
        try {
            Files.createDirectories(target.getParent());
            Path temp = Files.createTempFile(target.getParent(), ".upload-", ".tmp");
            try {
                Files.write(temp, content);
                try {
                    Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (AtomicMoveNotSupportedException e) {
                    Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
                }
            } finally {
                Files.deleteIfExists(temp);
            }
        } catch (IOException e) {
            throw new UncheckedIOException("Could not store " + key, e);
        }
    }

    public Path path(String key) {
        return resolve(key);
    }

    public boolean exists(String key) {
        return key != null && Files.isRegularFile(resolve(key));
    }

    public void deleteQuietly(String key) {
        if (key == null) {
            return;
        }
        try {
            Files.deleteIfExists(resolve(key));
        } catch (IOException | RuntimeException e) {
            log.warn("Could not delete {}: {}", key, e.getMessage());
        }
    }

    /** Removes a whole folder (used when a room expires). */
    public void deleteTree(String prefix) {
        Path dir = resolve(prefix);
        if (!Files.exists(dir)) {
            return;
        }
        try (Stream<Path> paths = Files.walk(dir)) {
            paths.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException e) {
                    log.warn("Could not delete {}: {}", p, e.getMessage());
                }
            });
        } catch (IOException e) {
            log.warn("Could not delete {}: {}", dir, e.getMessage());
        }
    }

    private Path resolve(String key) {
        Path resolved = root.resolve(key).normalize();
        if (!resolved.startsWith(root) || resolved.equals(root)) {
            throw new IllegalArgumentException("Invalid storage key");
        }
        return resolved;
    }
}
