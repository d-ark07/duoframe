package com.duoframe.controller;

import java.time.Duration;

import com.duoframe.dto.RoomStateDto;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.service.ApiException;
import com.duoframe.service.AuthenticatedParticipant;
import com.duoframe.service.PhotoService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Photo uploads, submission ("Pass to partner" / "Finish") and authorised photo downloads.
 *
 * <pre>
 * PUT  /api/rooms/{code}/photos/{slot}          raw JPEG/PNG body; stores or retakes slot 1-4 (idempotent)
 * POST /api/rooms/{code}/submit                 confirm all four photos and hand over / complete (idempotent)
 * GET  /api/rooms/{code}/photos/{role}/{slot}   the image, if the caller is allowed to see it
 * </pre>
 * PUT is used because writing the same photo to the same slot twice has the same effect as writing it once.
 */
@RestController
@RequestMapping("/api/rooms/{code}")
public class PhotoController {

    private final PhotoService photoService;

    public PhotoController(PhotoService photoService) {
        this.photoService = photoService;
    }

    @PutMapping(path = "/photos/{slot}", consumes = {MediaType.IMAGE_JPEG_VALUE, MediaType.IMAGE_PNG_VALUE})
    public ResponseEntity<RoomStateDto> upload(AuthenticatedParticipant caller, @PathVariable int slot,
                                               @RequestBody byte[] image) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(photoService.savePhoto(caller, slot, image));
    }

    @PostMapping("/submit")
    public ResponseEntity<RoomStateDto> submit(AuthenticatedParticipant caller) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(photoService.submit(caller));
    }

    @GetMapping("/photos/{role}/{slot}")
    public ResponseEntity<Resource> photo(AuthenticatedParticipant caller, @PathVariable String role,
                                          @PathVariable int slot) {
        ParticipantRole owner = ParticipantRole.fromPathSegment(role)
                .orElseThrow(() -> ApiException.notFound("PHOTO_NOT_FOUND", "Photo not found."));
        PhotoService.StoredImage image = photoService.loadPhoto(caller, owner, slot);
        return ResponseEntity.ok()
                // URLs carry ?v=<revision>, so a cached copy can never be stale; private keeps it off shared caches.
                .cacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePrivate())
                .contentType(MediaType.parseMediaType(image.contentType()))
                .body(new FileSystemResource(image.path()));
    }
}
