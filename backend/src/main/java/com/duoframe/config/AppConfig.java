package com.duoframe.config;

import java.time.Clock;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class AppConfig {

    /** All timestamps are taken from this clock so tests can control time. */
    @Bean
    public Clock clock() {
        return Clock.systemUTC();
    }
}
