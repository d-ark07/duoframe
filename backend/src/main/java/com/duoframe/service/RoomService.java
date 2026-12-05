package com.duoframe.service;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.EnumMap;
import java.util.Map;
import java.util.Optional;

import com.duoframe.dto.CreateRoomRequest;
import com.duoframe.dto.InvitePreviewResponse;
import com.duoframe.dto.JoinRequest;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.dto.SessionResponse;
import com.duoframe.entity.Participant;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.entity.Room;
import com.duoframe.repository.ParticipantRepository;
import com.duoframe.repository.RoomRepository;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Room lifecycle: creation, joining, authentication and snapshots.
 *
 * <p>Every operation that changes a room loads it with a row lock ({@code SELECT ... FOR UPDATE}). Two
 * simultaneous joins can therefore never both take the guest seat, and uploads can't race a turn change.
 */
@Service
public class RoomService {

    private static final int MAX_CODE_ATTEMPTS = 20;

    private final RoomRepository rooms;
    private final ParticipantRepository participants;
    private final TokenService tokens;
    private final RoomViewMapper mapper;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    public RoomService(RoomRepository rooms, ParticipantRepository participants, TokenService tokens,
                       RoomViewMapper mapper, ApplicationEventPublisher events, Clock clock) {
        this.rooms = rooms;
        this.participants = participants;
        this.tokens = tokens;
        this.mapper = mapper;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    public SessionResponse createRoom(CreateRoomRequest request) {
        String name = cleanName(request.displayName());
        String tokenHash = tokens.hash(request.token());

        // A retried create with the same token returns the room that was already made for it.
        Optional<Participant> existing = participants.findByTokenHash(tokenHash);
        if (existing.isPresent()) {
            Participant participant = existing.get();
            if (participant.getRole() != ParticipantRole.HOST) {
                throw ApiException.conflict("TOKEN_IN_USE", "This session token is already in use.");
            }
            return session(participant.getRoom(), ParticipantRole.HOST);
        }

        Instant now = clock.instant();
        LocalDate date = request.localDate() != null ? request.localDate() : LocalDate.ofInstant(now, ZoneOffset.UTC);
        Room room = new Room(uniqueCode(), date, now);
        room.addParticipant(new Participant(room, ParticipantRole.HOST, name, tokenHash, now));
        room.touch(now);
        rooms.saveAndFlush(room);
        return session(room, ParticipantRole.HOST);
    }

    @Transactional(readOnly = true)
    public InvitePreviewResponse invitePreview(String rawCode) {
        Room room = rooms.findByCode(requireCode(rawCode)).orElseThrow(ApiException::roomNotFound);
        String hostName = room.participant(ParticipantRole.HOST).map(Participant::getDisplayName).orElse(null);
        String availability = room.participant(ParticipantRole.GUEST).isPresent() ? "FULL" : "OPEN";
        return new InvitePreviewResponse(room.getCode(), hostName, availability);
    }

    @Transactional
    public SessionResponse joinRoom(String rawCode, JoinRequest request) {
        String code = requireCode(rawCode);
        String name = cleanName(request.displayName());
        String tokenHash = tokens.hash(request.token());

        Room room = rooms.findByCodeForUpdate(code).orElseThrow(ApiException::roomNotFound);

        // Re-joining with a known token (retry, reload, or the host opening their own link) restores the seat.
        Optional<Participant> sameToken = room.getParticipants().stream()
                .filter(p -> p.getTokenHash().equals(tokenHash))
                .findFirst();
        if (sameToken.isPresent()) {
            return session(room, sameToken.get().getRole());
        }
        if (participants.findByTokenHash(tokenHash).isPresent()) {
            throw ApiException.conflict("TOKEN_IN_USE", "This session token is already in use.");
        }
        if (room.participant(ParticipantRole.GUEST).isPresent()) {
            throw ApiException.conflict("ROOM_FULL", "This booth already has two people in it.");
        }

        Instant now = clock.instant();
        room.addParticipant(new Participant(room, ParticipantRole.GUEST, name, tokenHash, now));
        room.touch(now);
        rooms.saveAndFlush(room);
        events.publishEvent(new RoomChangedEvent(code, RoomChangedEvent.Reason.PARTNER_JOINED,
                ParticipantRole.GUEST));
        return session(room, ParticipantRole.GUEST);
    }

    /**
     * Resolves a bearer token to a participant of the given room.
     *
     * @throws ApiException 401 for a missing or unknown token, 403 when the token belongs to another room,
     *                      404 when the room doesn't exist (any more)
     */
    @Transactional(readOnly = true)
    public AuthenticatedParticipant authenticate(String rawCode, String token) {
        String code = tokens.normalizeCode(rawCode);
        if (code == null) {
            throw ApiException.roomNotFound();
        }
        Optional<Participant> participant = tokens.isWellFormedToken(token)
                ? participants.findByTokenHash(tokens.hash(token))
                : Optional.empty();
        if (participant.isPresent() && participant.get().getRoom().getCode().equals(code)) {
            Participant p = participant.get();
            return new AuthenticatedParticipant(p.getId(), code, p.getRole(), p.getDisplayName());
        }
        // Failure: report a missing room first, then a missing identity, then a token for a different room.
        if (!rooms.existsByCode(code)) {
            throw ApiException.roomNotFound();
        }
        if (participant.isEmpty()) {
            throw ApiException.unauthorized("You are not part of this booth. Join it with the invitation link.");
        }
        throw ApiException.forbidden("ROOM_ACCESS_DENIED", "You don't have access to this booth.");
    }

    @Transactional(readOnly = true)
    public RoomStateDto state(AuthenticatedParticipant caller) {
        Room room = rooms.findByCode(caller.roomCode()).orElseThrow(ApiException::roomNotFound);
        return mapper.toState(room, caller.role());
    }

    /** Snapshots for both seats, built in one read. Empty when the room no longer exists. */
    @Transactional(readOnly = true)
    public Optional<Map<ParticipantRole, RoomStateDto>> snapshots(String code) {
        return rooms.findByCode(code).map(room -> {
            Map<ParticipantRole, RoomStateDto> result = new EnumMap<>(ParticipantRole.class);
            for (ParticipantRole role : ParticipantRole.values()) {
                if (room.participant(role).isPresent()) {
                    result.put(role, mapper.toState(room, role));
                }
            }
            return result;
        });
    }

    @Transactional
    public void markSeen(long participantId) {
        participants.findById(participantId).ifPresent(p -> p.markSeen(clock.instant()));
    }

    private SessionResponse session(Room room, ParticipantRole role) {
        return new SessionResponse(room.getCode(), role, mapper.toState(room, role));
    }

    private String uniqueCode() {
        for (int i = 0; i < MAX_CODE_ATTEMPTS; i++) {
            String code = tokens.newRoomCode();
            if (!rooms.existsByCode(code)) {
                return code;
            }
        }
        throw new IllegalStateException("Could not allocate a unique room code");
    }

    private String requireCode(String rawCode) {
        String code = tokens.normalizeCode(rawCode);
        if (code == null) {
            throw ApiException.roomNotFound();
        }
        return code;
    }

    /** Trims, collapses whitespace and removes control characters; 1-24 visible characters remain. */
    static String cleanName(String raw) {
        String cleaned = raw == null ? "" : raw.replaceAll("\\p{Cntrl}", "").replaceAll("\\s+", " ").strip();
        if (cleaned.isEmpty()) {
            throw ApiException.badRequest("INVALID_NAME", "Please enter your name.");
        }
        if (cleaned.codePointCount(0, cleaned.length()) > 24) {
            throw ApiException.badRequest("INVALID_NAME", "Names can be at most 24 characters.");
        }
        return cleaned;
    }
}
