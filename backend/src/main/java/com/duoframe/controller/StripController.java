package com.duoframe.controller;

import java.time.Duration;

import com.duoframe.dto.RoomStateDto;
import com.duoframe.dto.StripSettingsRequest;
import com.duoframe.service.AuthenticatedParticipant;
import com.duoframe.service.StripService;
import jakarta.validation.Valid;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Finalisation of the shared strip.
 *
 * <pre>
 * PUT /api/rooms/{code}/strip/settings          title, date, theme, layout, filter (shared by both)
 * PUT /api/rooms/{code}/strip?revision=N         PNG rendered from settings revision N (stored once per revision)
 * GET /api/rooms/{code}/strip/{png|jpeg}         download; add ?download=1 for an attachment
 * </pre>
 */
@RestController
@RequestMapping("/api/rooms/{code}/strip")
public class StripController {

    private final StripService stripService;

    public StripController(StripService stripService) {
        this.stripService = stripService;
    }

    @PutMapping("/settings")
    public ResponseEntity<RoomStateDto> settings(AuthenticatedParticipant caller,
                                                 @Valid @RequestBody StripSettingsRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(stripService.updateSettings(caller, request));
    }

    @PutMapping(consumes = MediaType.IMAGE_PNG_VALUE)
    public ResponseEntity<RoomStateDto> upload(AuthenticatedParticipant caller, @RequestParam int revision,
                                               @RequestBody byte[] png) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(stripService.storeStrip(caller, revision, png));
    }

    @GetMapping("/{format}")
    public ResponseEntity<Resource> download(AuthenticatedParticipant caller, @PathVariable String format,
                                             @RequestParam(defaultValue = "false") boolean download) {
        StripService.StripFile file = stripService.loadStrip(caller, format);
        var disposition = (download ? ContentDisposition.attachment() : ContentDisposition.inline())
                .filename(file.fileName())
                .build();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(Duration.ofHours(1)).cachePrivate())
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .contentType(MediaType.parseMediaType(file.contentType()))
                .body(new FileSystemResource(file.path()));
    }
}
