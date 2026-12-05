package com.duoframe.service;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.Clock;
import java.time.Instant;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;

import com.duoframe.config.DuoFrameProperties;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.dto.StripSettingsRequest;
import com.duoframe.entity.Room;
import com.duoframe.entity.RoomStatus;
import com.duoframe.entity.StripTheme;
import com.duoframe.repository.RoomRepository;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Final strip: shared customisation, storage of the rendering and the PNG/JPEG downloads.
 *
 * <p>The strip is composed in the browser with the Canvas API, using the same fonts and photos on both sides.
 * One participant uploads the lossless PNG for the current settings revision. The server validates it and stores
 * it together with a JPEG encoded here. Both people then download the same stored files. A strip can only be
 * stored once both sessions are complete, and only for the current settings revision. Later uploads for that
 * revision are ignored, so the partner's duplicate rendering never replaces the strip.
 */
@Service
public class StripService {

    public static final String JPEG = "jpeg";
    public static final String PNG = "png";

    private static final int MIN_WIDTH = 400;
    private static final int MAX_WIDTH = 2400;
    private static final int MAX_HEIGHT = 12000;
    private static final float JPEG_QUALITY = 0.92f;

    private final RoomRepository rooms;
    private final FileStorageService storage;
    private final ImageInspector inspector;
    private final RoomViewMapper mapper;
    private final ApplicationEventPublisher events;
    private final DuoFrameProperties properties;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final TransactionTemplate readOnlyTx;

    public StripService(RoomRepository rooms, FileStorageService storage, ImageInspector inspector,
                        RoomViewMapper mapper, ApplicationEventPublisher events, DuoFrameProperties properties,
                        Clock clock, TransactionTemplate transactionTemplate) {
        this.rooms = rooms;
        this.storage = storage;
        this.inspector = inspector;
        this.mapper = mapper;
        this.events = events;
        this.properties = properties;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionTemplate.getTransactionManager());
        this.readOnlyTx = new TransactionTemplate(transactionTemplate.getTransactionManager());
        this.readOnlyTx.setReadOnly(true);
    }

    @Transactional
    public RoomStateDto updateSettings(AuthenticatedParticipant caller, StripSettingsRequest request) {
        Room room = rooms.findByCodeForUpdate(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
        String title = request.title() == null ? null : request.title().replaceAll("\\p{Cntrl}", "").strip();
        boolean changed = room.applyStripSettings(title, request.date(), request.theme(), request.layout(),
                request.filter(), caller.role());
        if (changed) {
            room.touch(clock.instant());
            rooms.flush();
            events.publishEvent(new RoomChangedEvent(room.getCode(), RoomChangedEvent.Reason.SETTINGS_CHANGED,
                    caller.role()));
        }
        return mapper.toState(room, caller.role());
    }

    /**
     * Runs in three short phases so the room row is never locked while images are decoded or encoded:
     * a quick read that rejects stale or duplicate uploads, validation and JPEG encoding without a transaction,
     * and finally a locked write that re-checks the revision before storing.
     */
    public RoomStateDto storeStrip(AuthenticatedParticipant caller, int settingsRevision, byte[] png) {
        if (png.length > properties.maxStripSize().toBytes()) {
            throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "STRIP_TOO_LARGE", "The strip image is too large.");
        }

        PreCheck pre = readOnlyTx.execute(status -> {
            Room room = rooms.findByCode(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
            return isDuplicateOrRejected(room, settingsRevision)
                    ? new PreCheck(mapper.toState(room, caller.role()), null)
                    : new PreCheck(null, room.getStripTheme());
        });
        if (pre.duplicateState() != null) {
            return pre.duplicateState();
        }

        ImageInspector.ImageInfo info = inspector.inspect(png);
        if (info.format() != ImageInspector.Format.PNG) {
            throw ApiException.badRequest("INVALID_IMAGE", "The strip must be uploaded as PNG.");
        }
        if (info.width() < MIN_WIDTH || info.width() > MAX_WIDTH || info.height() < info.width()
                || info.height() > MAX_HEIGHT) {
            throw ApiException.badRequest("INVALID_IMAGE", "The strip dimensions are out of range.");
        }
        byte[] jpeg = toJpeg(png, pre.theme());

        return tx.execute(status -> {
            Room room = rooms.findByCodeForUpdate(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
            if (isDuplicateOrRejected(room, settingsRevision)) {
                return mapper.toState(room, caller.role());
            }

            Instant now = clock.instant();
            String pngKey = FileStorageService.stripKey(room.getCode(), settingsRevision, PNG);
            String jpegKey = FileStorageService.stripKey(room.getCode(), settingsRevision, "jpg");
            storage.write(pngKey, png);
            storage.write(jpegKey, jpeg);
            TransactionHooks.afterRollback(() -> {
                storage.deleteQuietly(pngKey);
                storage.deleteQuietly(jpegKey);
            });

            String previous = room.recordStrip(pngKey, info.width(), info.height(), png.length, now);
            if (previous != null && !previous.equals(pngKey)) {
                TransactionHooks.afterCommit(() -> {
                    storage.deleteQuietly(previous);
                    storage.deleteQuietly(jpegKeyFor(previous));
                });
            }
            room.touch(now);
            rooms.flush();

            events.publishEvent(new RoomChangedEvent(room.getCode(), RoomChangedEvent.Reason.STRIP_READY,
                    caller.role()));
            return mapper.toState(room, caller.role());
        });
    }

    private record PreCheck(RoomStateDto duplicateState, StripTheme theme) {
    }

    public record StripFile(java.nio.file.Path path, String contentType, String fileName) {
    }

    @Transactional(readOnly = true)
    public StripFile loadStrip(AuthenticatedParticipant caller, String format) {
        Room room = rooms.findByCode(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
        if (room.getStatus() != RoomStatus.COMPLETED || !room.isStripCurrent()) {
            throw ApiException.notFound("STRIP_NOT_READY", "The strip is still being developed.");
        }
        String key = switch (format) {
            case PNG -> room.getStripStorageKey();
            case JPEG -> jpegKeyFor(room.getStripStorageKey());
            default -> throw ApiException.badRequest("INVALID_FORMAT", "Choose png or jpeg.");
        };
        if (!storage.exists(key)) {
            throw ApiException.notFound("STRIP_NOT_READY", "The strip is still being developed.");
        }
        String extension = PNG.equals(format) ? "png" : "jpg";
        String contentType = PNG.equals(format) ? "image/png" : "image/jpeg";
        String fileName = "duoframe-%s.%s".formatted(room.getCode().toLowerCase(java.util.Locale.ROOT), extension);
        return new StripFile(storage.path(key), contentType, fileName);
    }

    /**
     * {@code true} when the upload must not be stored: the strip already exists for this revision (duplicate,
     * answered with the current state) or the room isn't complete / the revision is stale (error).
     */
    private static boolean isDuplicateOrRejected(Room room, int settingsRevision) {
        if (room.getStatus() != RoomStatus.COMPLETED) {
            throw ApiException.conflict("ROOM_NOT_COMPLETED",
                    "The strip can only be developed after both of you finished your photos.");
        }
        if (settingsRevision != room.getSettingsRevision()) {
            throw ApiException.conflict("STRIP_OUTDATED", "The strip settings changed in the meantime.");
        }
        return room.isStripCurrent();
    }

    private static String jpegKeyFor(String pngKey) {
        return pngKey.substring(0, pngKey.length() - ".png".length()) + ".jpg";
    }

    /** Re-encodes the uploaded PNG as a high quality JPEG, flattening any transparency onto the paper colour. */
    static byte[] toJpeg(byte[] png, StripTheme theme) {
        try {
            BufferedImage source = ImageIO.read(new ByteArrayInputStream(png));
            if (source == null) {
                throw ApiException.badRequest("INVALID_IMAGE", "The strip image could not be read.");
            }
            BufferedImage rgb = new BufferedImage(source.getWidth(), source.getHeight(), BufferedImage.TYPE_INT_RGB);
            Graphics2D g = rgb.createGraphics();
            try {
                g.setColor(paper(theme));
                g.fillRect(0, 0, rgb.getWidth(), rgb.getHeight());
                g.drawImage(source, 0, 0, null);
            } finally {
                g.dispose();
            }

            ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
            ByteArrayOutputStream out = new ByteArrayOutputStream(png.length / 3);
            try (ImageOutputStream ios = ImageIO.createImageOutputStream(out)) {
                writer.setOutput(ios);
                ImageWriteParam param = writer.getDefaultWriteParam();
                param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                param.setCompressionQuality(JPEG_QUALITY);
                writer.write(null, new IIOImage(rgb, null, null), param);
            } finally {
                writer.dispose();
            }
            return out.toByteArray();
        } catch (IOException e) {
            throw ApiException.badRequest("INVALID_IMAGE", "The strip image could not be read.");
        }
    }

    private static Color paper(StripTheme theme) {
        return switch (theme) {
            case CREAM -> new Color(0xF7F1E6);
            case BLUSH -> new Color(0xF6E4DE);
            case SAGE -> new Color(0xE5EADD);
            case NOIR -> new Color(0x1E1B19);
        };
    }
}
