package com.duoframe.controller;

import com.duoframe.dto.CreateRoomRequest;
import com.duoframe.dto.InvitePreviewResponse;
import com.duoframe.dto.JoinRequest;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.dto.SessionResponse;
import com.duoframe.service.AuthenticatedParticipant;
import com.duoframe.service.RoomService;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Room creation, invitation preview, joining and the room snapshot.
 *
 * <pre>
 * POST /api/rooms                 create a room, caller becomes HOST            (public)
 * GET  /api/rooms/{code}/invite   host name and whether the guest seat is free  (public)
 * POST /api/rooms/{code}/join     take the GUEST seat (or restore own seat)      (public)
 * GET  /api/rooms/{code}          current snapshot for the caller               (Bearer token)
 * </pre>
 */
@RestController
@RequestMapping("/api/rooms")
public class RoomController {

    private final RoomService roomService;

    public RoomController(RoomService roomService) {
        this.roomService = roomService;
    }

    @PostMapping
    public ResponseEntity<SessionResponse> create(@Valid @RequestBody CreateRoomRequest request) {
        return noStore(roomService.createRoom(request));
    }

    @GetMapping("/{code}/invite")
    public ResponseEntity<InvitePreviewResponse> invite(@PathVariable String code) {
        return noStore(roomService.invitePreview(code));
    }

    @PostMapping("/{code}/join")
    public ResponseEntity<SessionResponse> join(@PathVariable String code, @Valid @RequestBody JoinRequest request) {
        return noStore(roomService.joinRoom(code, request));
    }

    @GetMapping("/{code}")
    public ResponseEntity<RoomStateDto> state(AuthenticatedParticipant caller) {
        return noStore(roomService.state(caller));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
