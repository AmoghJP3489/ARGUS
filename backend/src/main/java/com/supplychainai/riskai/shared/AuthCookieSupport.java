package com.supplychainai.riskai.shared;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponentsBuilder;

import jakarta.servlet.http.HttpServletRequest;

@Component
public class AuthCookieSupport {

    public static final String DEFAULT_COOKIE_NAME = "ARGUS_ACCESS_TOKEN";
    private static final List<String> DEFAULT_ALLOWED_ORIGINS =
            List.of("http://localhost:5173", "http://localhost:3000");

    private final String cookieName;
    private final boolean cookieSecure;
    private final String cookieSameSite;
    private final String validatedFrontendRedirectUri;

    public AuthCookieSupport(
            @Value("${security.jwt.cookie-name:" + DEFAULT_COOKIE_NAME + "}") String cookieName,
            @Value("${security.jwt.cookie-secure:false}") boolean cookieSecure,
            @Value("${security.jwt.cookie-same-site:Lax}") String cookieSameSite,
            @Value("${app.oauth2.frontend-redirect-uri:http://localhost:5173/}") String frontendRedirectUri,
            @Value("${app.cors.allowed-origins:http://localhost:5173,http://localhost:3000}") String allowedOriginsRaw) {
        this.cookieName = (cookieName == null || cookieName.isBlank())
                ? DEFAULT_COOKIE_NAME
                : cookieName.trim();
        this.cookieSecure = cookieSecure;
        this.cookieSameSite = (cookieSameSite == null || cookieSameSite.isBlank())
                ? "Lax"
                : cookieSameSite.trim();

        List<String> allowedOrigins = parseAllowedOrigins(allowedOriginsRaw);
        this.validatedFrontendRedirectUri = validateFrontendRedirectUri(frontendRedirectUri, allowedOrigins);
    }

    public String getCookieName() {
        return cookieName;
    }

    public ResponseCookie createAuthCookie(HttpServletRequest request, String jwtToken, long maxAgeSeconds) {
        return ResponseCookie.from(cookieName, jwtToken)
                .httpOnly(true)
                .secure(cookieSecure || (request != null && request.isSecure()))
                .path("/")
                .sameSite(cookieSameSite)
                .maxAge(Math.max(1L, maxAgeSeconds))
                .build();
    }

    public ResponseCookie clearAuthCookie(HttpServletRequest request) {
        return ResponseCookie.from(cookieName, "")
                .httpOnly(true)
                .secure(cookieSecure || (request != null && request.isSecure()))
                .path("/")
                .sameSite(cookieSameSite)
                .maxAge(0L)
                .build();
    }

    public String buildSuccessRedirectUrl() {
        return UriComponentsBuilder.fromUriString(validatedFrontendRedirectUri)
                .replaceQueryParam("auth", "success")
                .build(true)
                .toUriString();
    }

    public String buildErrorRedirectUrl(String reasonCode) {
        String safeReason = (reasonCode == null || reasonCode.isBlank())
                ? "oauth_failed"
                : reasonCode.replaceAll("[^a-zA-Z0-9_-]", "");
        if (safeReason.isEmpty()) {
            safeReason = "oauth_failed";
        }
        return UriComponentsBuilder.fromUriString(validatedFrontendRedirectUri)
                .replaceQueryParam("auth", "error")
                .replaceQueryParam("reason", safeReason)
                .build()
                .encode()
                .toUriString();
    }

    private List<String> parseAllowedOrigins(String allowedOriginsRaw) {
        List<String> parsed = Arrays.stream((allowedOriginsRaw == null ? "" : allowedOriginsRaw).split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList();
        return parsed.isEmpty() ? DEFAULT_ALLOWED_ORIGINS : parsed;
    }

    private String validateFrontendRedirectUri(String rawUri, List<String> allowedOrigins) {
        if (rawUri == null || rawUri.isBlank()) {
            throw new IllegalStateException("app.oauth2.frontend-redirect-uri must not be blank");
        }
        URI parsed;
        try {
            parsed = URI.create(rawUri.trim());
        } catch (IllegalArgumentException ex) {
            throw new IllegalStateException("Invalid app.oauth2.frontend-redirect-uri: " + rawUri, ex);
        }

        String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
        if ((!"http".equals(scheme) && !"https".equals(scheme))
                || parsed.getHost() == null
                || parsed.getHost().isBlank()
                || parsed.getUserInfo() != null) {
            throw new IllegalStateException("Invalid frontend redirect URI origin: " + rawUri);
        }

        String origin = scheme + "://" + parsed.getHost().toLowerCase(Locale.ROOT)
                + (parsed.getPort() != -1 ? ":" + parsed.getPort() : "");
        boolean originAllowed = allowedOrigins.stream()
                .anyMatch(allowed -> allowed.equalsIgnoreCase(origin));
        if (!originAllowed) {
            throw new IllegalStateException(
                    "app.oauth2.frontend-redirect-uri origin [" + origin + "] is not in allowed CORS origins");
        }

        return parsed.toString();
    }
}
