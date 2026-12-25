package com.supplychainai.riskai.news.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "google.news.api")
public record NewsApiData(String url) {
}
