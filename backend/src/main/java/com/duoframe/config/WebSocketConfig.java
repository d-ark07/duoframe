package com.duoframe.config;

import com.duoframe.controller.RoomWebSocketHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/**
 * Registers the room WebSocket endpoint at {@code /ws}. Clients authenticate with their first message, so no
 * secret ever appears in the handshake URL. Client messages are tiny (well below the container's default buffer),
 * and silent sockets are closed by {@link RoomWebSocketHandler}'s own idle sweep.
 */
@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final RoomWebSocketHandler roomWebSocketHandler;
    private final DuoFrameProperties properties;

    public WebSocketConfig(RoomWebSocketHandler roomWebSocketHandler, DuoFrameProperties properties) {
        this.roomWebSocketHandler = roomWebSocketHandler;
        this.properties = properties;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        var registration = registry.addHandler(roomWebSocketHandler, "/ws");
        // Without explicit origins Spring only accepts same-origin handshakes.
        if (!properties.allowedOrigins().isEmpty()) {
            registration.setAllowedOriginPatterns(properties.allowedOrigins().toArray(String[]::new));
        }
    }
}
