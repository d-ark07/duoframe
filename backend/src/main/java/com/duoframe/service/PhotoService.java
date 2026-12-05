package com.duoframe.service;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;

import com.duoframe.config.DuoFrameProperties;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.entity.Participant;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.entity.Photo;
import com.duoframe.entity.Room;
import com.duoframe.entity.RoomStatus;
import com.duoframe.repository.RoomRepository;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The capture session rules: who may upload, how many photos, and handing the booth over.
 *
 * <ul>
 *   <li>Only the participant whose turn it is may upload, and only until they submitted.</li>
 *   <li>Slots are 1-4 and filled in order; an existing slot may be replaced (retake).</li>
 *   <li>Re-uploading identical bytes to a slot is a no-op, so network retries never create duplicates.</li>
 *   <li>Submitting requires exactly four photos and is idempotent.</li>
 * </ul>
 */
@Service
public class PhotoService {

    private static final int MIN_DIMENSION = 120;
    private static final int MAX_DIMENSION = 4096;

    private final RoomRepository rooms;
    private final FileStorageService storage;
    private final ImageInspector inspector;
    private final TokenService tokens;
    private final RoomViewMapper mapper;
    private final ApplicationEventPublisher events;
    private final DuoFrameProperties properties;
    private final Clock clock;

    public PhotoService(RoomRepository rooms, FileStorageService storage, ImageInspector inspector,
                        TokenService tokens, RoomViewMapper mapper, ApplicationEventPublisher events,
                        DuoFrameProperties properties, Clock clock) {
        this.rooms = rooms;
        this.storage = storage;
        this.inspector = inspector;
        this.tokens = tokens;
        this.mapper = mapper;
        this.events = events;
        this.properties = properties;
        this.clock = clock;
    }

    @Transactional
    public RoomStateDto savePhoto(AuthenticatedParticipant caller, int slot, byte[] bytes) {
        if (slot < 1 || slot > Room.PHOTOS_PER_PARTICIPANT) {
            throw ApiException.badRequest("INVALID_SLOT", "Photo slot must be between 1 and 4.");
        }
        if (bytes.length > properties.maxPhotoSize().toBytes()) {
            throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "PHOTO_TOO_LARGE", "That photo is too large.");
        }

        Room room = lockRoom(caller);
        Participant participant = requireActiveParticipant(room, caller);
        if (participant.hasSubmitted()) {
            throw ApiException.conflict("ALREADY_SUBMITTED", "Your photos were already submitted.");
        }
        Photo existing = participant.photo(slot).orElse(null);
        if (existing == null && slot != participant.photoCount() + 1) {
            throw ApiException.conflict("SLOT_OUT_OF_ORDER",
                    "Photos are taken in order. Next up is photo " + (participant.photoCount() + 1) + ".");
        }

        String contentHash = tokens.hash(bytes);
        if (existing != null && contentHash.equals(existing.getContentHash())) {
            // Duplicate delivery of the same photo: nothing changes.
            return mapper.toState(room, caller.role());
        }

        ImageInspector.ImageInfo info = inspector.inspect(bytes);
        if (info.width() < MIN_DIMENSION || info.height() < MIN_DIMENSION
                || info.width() > MAX_DIMENSION || info.height() > MAX_DIMENSION) {
            throw ApiException.badRequest("INVALID_IMAGE", "Photo dimensions are out of range.");
        }

        Instant now = clock.instant();
        String key = FileStorageService.photoKey(room.getCode(), caller.role().pathSegment(), slot,
                UUID.randomUUID().toString().substring(0, 8), info.format().extension());
        storage.write(key, bytes);
        TransactionHooks.afterRollback(() -> storage.deleteQuietly(key));

        Photo photo = existing != null ? existing : new Photo(participant, slot, now);
        String replaced = photo.replaceFile(key, info.format().contentType(), contentHash, bytes.length,
                info.width(), info.height(), now);
        if (existing == null) {
            participant.addPhoto(photo);
        }
        if (replaced != null) {
            TransactionHooks.afterCommit(() -> storage.deleteQuietly(replaced));
        }
        room.touch(now);
        rooms.flush();

        events.publishEvent(new RoomChangedEvent(room.getCode(), RoomChangedEvent.Reason.PHOTO_SAVED,
                caller.role()));
        return mapper.toState(room, caller.role());
    }

    /**
     * Confirms the caller's four photos. For the host this passes the booth to the guest; for the guest it
     * completes the room. Repeating the call after it succeeded changes nothing.
     */
    @Transactional
    public RoomStateDto submit(AuthenticatedParticipant caller) {
        Room room = lockRoom(caller);
        Participant participant = room.participant(caller.role()).orElseThrow(ApiException::roomNotFound);
        if (participant.hasSubmitted()) {
            return mapper.toState(room, caller.role());
        }
        requireActiveParticipant(room, caller);
        if (participant.photoCount() != Room.PHOTOS_PER_PARTICIPANT) {
            throw ApiException.conflict("PHOTOS_INCOMPLETE",
                    "Take all four photos first (" + participant.photoCount() + "/4).");
        }
        if (caller.role() == ParticipantRole.HOST && room.participant(ParticipantRole.GUEST).isEmpty()) {
            throw ApiException.conflict("PARTNER_NOT_JOINED",
                    "Your partner hasn't joined yet. Share the invite link first.");
        }

        Instant now = clock.instant();
        participant.markSubmitted(now);
        RoomChangedEvent.Reason reason;
        if (caller.role() == ParticipantRole.HOST) {
            room.passToGuest();
            reason = RoomChangedEvent.Reason.PASSED;
        } else {
            room.markCompleted(caller.role(), now);
            reason = RoomChangedEvent.Reason.COMPLETED;
        }
        room.touch(now);
        rooms.flush();

        events.publishEvent(new RoomChangedEvent(room.getCode(), reason, caller.role()));
        return mapper.toState(room, caller.role());
    }

    public record StoredImage(Path path, String contentType, int revision) {
    }

    @Transactional(readOnly = true)
    public StoredImage loadPhoto(AuthenticatedParticipant caller, ParticipantRole owner, int slot) {
        Room room = rooms.findByCode(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
        if (!room.getStatus().photosVisible(caller.role(), owner)) {
            throw ApiException.forbidden("PHOTO_HIDDEN", "These photos are revealed later.");
        }
        Photo photo = room.participant(owner)
                .flatMap(p -> p.photo(slot))
                .filter(p -> storage.exists(p.getStorageKey()))
                .orElseThrow(() -> ApiException.notFound("PHOTO_NOT_FOUND", "Photo not found."));
        return new StoredImage(storage.path(photo.getStorageKey()), photo.getContentType(), photo.getRevision());
    }

    private Room lockRoom(AuthenticatedParticipant caller) {
        return rooms.findByCodeForUpdate(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
    }

    private static Participant requireActiveParticipant(Room room, AuthenticatedParticipant caller) {
        RoomStatus status = room.getStatus();
        if (status == RoomStatus.COMPLETED) {
            throw ApiException.conflict("ROOM_COMPLETED", "This booth is already complete.");
        }
        if (!status.isActive(caller.role())) {
            String message = caller.role() == ParticipantRole.GUEST
                    ? "It's not your turn yet. Your partner is still taking their photos."
                    : "You already passed the booth to your partner.";
            throw ApiException.forbidden("NOT_YOUR_TURN", message);
        }
        return room.participant(caller.role()).orElseThrow(ApiException::roomNotFound);
    }
}
