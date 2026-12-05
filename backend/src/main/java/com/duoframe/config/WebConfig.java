package com.duoframe.config;

import java.util.List;

import com.duoframe.controller.ParticipantArgumentResolver;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final ParticipantArgumentResolver participantArgumentResolver;

    public WebConfig(ParticipantArgumentResolver participantArgumentResolver) {
        this.participantArgumentResolver = participantArgumentResolver;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(participantArgumentResolver);
    }
}
