package com.duoframe;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class DuoFrameApplication {

    public static void main(String[] args) {
        SpringApplication.run(DuoFrameApplication.class, args);
    }
}
