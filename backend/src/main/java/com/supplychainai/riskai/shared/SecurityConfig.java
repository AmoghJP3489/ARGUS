package com.supplychainai.riskai.shared;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionOutcome;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.SpringBootCondition;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.config.oauth2.client.CommonOAuth2Provider;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.OncePerRequestFilter;

import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierRole;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@Configuration
public class SecurityConfig {

    private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);

    private static final List<String> DEFAULT_ALLOWED_ORIGINS =
            List.of("http://localhost:5173", "http://localhost:3000");

    private final OauthSuccessHandler successHandler;
    private final SupplierRepository supplierRepository;
    private final List<String> allowedOrigins;
    private final String authCookieName;
    private final boolean authCookieSecure;
    private final String authCookieSameSite;

    public SecurityConfig(
            OauthSuccessHandler successHandler,
            SupplierRepository supplierRepository,
            String allowedOrigins) {
        this(successHandler, supplierRepository, allowedOrigins,
                AuthCookieSupport.DEFAULT_COOKIE_NAME, false, "Lax");
    }

    @Autowired
    public SecurityConfig(
            OauthSuccessHandler successHandler,
            SupplierRepository supplierRepository,
            @Value("${app.cors.allowed-origins:http://localhost:5173,http://localhost:3000}") String allowedOrigins,
            @Value("${security.jwt.cookie-name:" + AuthCookieSupport.DEFAULT_COOKIE_NAME + "}") String authCookieName,
            @Value("${security.jwt.cookie-secure:false}") boolean authCookieSecure,
            @Value("${security.jwt.cookie-same-site:Lax}") String authCookieSameSite) {
        this.successHandler = successHandler;
        this.supplierRepository = supplierRepository;
        this.authCookieName = (authCookieName == null || authCookieName.isBlank())
                ? AuthCookieSupport.DEFAULT_COOKIE_NAME
                : authCookieName.trim();
        this.authCookieSecure = authCookieSecure;
        this.authCookieSameSite = (authCookieSameSite == null || authCookieSameSite.isBlank())
                ? "Lax"
                : authCookieSameSite.trim();
        List<String> parsedOrigins = Arrays.stream((allowedOrigins == null ? "" : allowedOrigins).split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList();
        this.allowedOrigins = parsedOrigins.isEmpty() ? DEFAULT_ALLOWED_ORIGINS : parsedOrigins;
        if (this.allowedOrigins.contains("*")) {
            throw new IllegalStateException(
                    "Wildcard '*' origin is not permitted when CORS allowCredentials is true");
        }
    }

    @Bean
    @Order(1)
    SecurityFilterChain apiSecurity(HttpSecurity http) throws Exception {
        CookieCsrfTokenRepository csrfRepository = CookieCsrfTokenRepository.withHttpOnlyFalse();
        csrfRepository.setCookiePath("/");
        csrfRepository.setCookieCustomizer(cookie -> cookie
                .secure(authCookieSecure)
                .sameSite(authCookieSameSite));

        http
            .securityMatcher("/api/**")
            .cors(Customizer.withDefaults())
            .csrf(csrf -> csrf
                    .csrfTokenRepository(csrfRepository)
                    .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler())
                    .requireCsrfProtectionMatcher(cookieAuthenticatedStateChangeMatcher()))
            .sessionManagement(session -> session
                    .sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(auth -> auth
                    .requestMatchers(HttpMethod.OPTIONS, "/api/**").permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/causal/health").permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                    .requestMatchers(HttpMethod.POST, "/api/auth/logout").permitAll()
                    .requestMatchers("/api/supplier/me", "/api/supplier/docs/**").hasRole("SUPPLIER")
                    .requestMatchers(HttpMethod.GET, "/api/admin/docs/download/**").hasAnyRole("SUPPLIER", "ADMIN")
                    .requestMatchers("/api/admin/**").hasRole("ADMIN")
                    .requestMatchers("/api/risk/**").access(verifiedSupplierAuthorizationManager())
                    .requestMatchers("/api/causal/**").access(verifiedSupplierAuthorizationManager())
                    .anyRequest().access(verifiedSupplierAuthorizationManager()))
            .oauth2ResourceServer(oauth2 -> oauth2
                    .bearerTokenResolver(cookieOrHeaderBearerTokenResolver())
                    .jwt(jwt -> jwt.jwtAuthenticationConverter(
                            jwtAuthenticationConverter())))
            .addFilterBefore(
                    cookieCsrfEnforcementFilter(csrfRepository),
                    BearerTokenAuthenticationFilter.class);

        return http.build();
    }

    private OncePerRequestFilter cookieCsrfEnforcementFilter(CookieCsrfTokenRepository csrfRepository) {
        RequestMatcher matcher = cookieAuthenticatedStateChangeMatcher();
        return new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(
                    HttpServletRequest request,
                    HttpServletResponse response,
                    FilterChain filterChain) throws ServletException, IOException {
                if (!matcher.matches(request)) {
                    filterChain.doFilter(request, response);
                    return;
                }

                CsrfToken expectedToken = csrfRepository.loadToken(request);
                String providedToken = expectedToken != null
                        ? request.getHeader(expectedToken.getHeaderName())
                        : null;

                if (expectedToken == null
                        || expectedToken.getToken() == null
                        || expectedToken.getToken().isBlank()
                        || providedToken == null
                        || !MessageDigest.isEqual(
                                expectedToken.getToken().getBytes(StandardCharsets.UTF_8),
                                providedToken.getBytes(StandardCharsets.UTF_8))) {
                    response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    response.getWriter().write(
                            "{\"error\":\"invalid_csrf\",\"message\":\"Invalid or missing CSRF token\"}");
                    return;
                }

                filterChain.doFilter(request, response);
            }
        };
    }

    private RequestMatcher cookieAuthenticatedStateChangeMatcher() {
        return request -> {
            String method = request.getMethod();
            if ("GET".equalsIgnoreCase(method)
                    || "HEAD".equalsIgnoreCase(method)
                    || "OPTIONS".equalsIgnoreCase(method)
                    || "TRACE".equalsIgnoreCase(method)) {
                return false;
            }
            String authHeader = request.getHeader(HttpHeaders.AUTHORIZATION);
            if (authHeader != null && authHeader.regionMatches(true, 0, "Bearer ", 0, 7)) {
                return false;
            }
            Cookie[] cookies = request.getCookies();
            if (cookies == null) {
                return false;
            }
            for (Cookie cookie : cookies) {
                if (authCookieName.equals(cookie.getName())
                        && cookie.getValue() != null
                        && !cookie.getValue().isBlank()) {
                    return true;
                }
            }
            return false;
        };
    }

    private AuthorizationManager<RequestAuthorizationContext> verifiedSupplierAuthorizationManager() {
        return (authenticationSupplier, context) -> authorizeVerifiedSupplier(authenticationSupplier.get());
    }

    private AuthorizationDecision authorizeVerifiedSupplier(Authentication authentication) {
        if (authentication == null
                || !authentication.isAuthenticated()
                || authentication instanceof AnonymousAuthenticationToken) {
            return new AuthorizationDecision(false);
        }

        boolean hasSupplierRole = authentication.getAuthorities().stream()
                .anyMatch(authority -> "ROLE_SUPPLIER".equals(authority.getAuthority()));
        if (!hasSupplierRole) {
            return new AuthorizationDecision(false);
        }

        Long supplierId;
        try {
            supplierId = Long.valueOf(authentication.getName());
        } catch (NumberFormatException ex) {
            return new AuthorizationDecision(false);
        }

        boolean isVerified = supplierRepository.findById(supplierId)
                .map(supplier -> supplier.getRole() == SupplierRole.SUPPLIER
                        && supplier.getVerificationStatus() == SupplierVerificationStatus.VERIFIED)
                .orElse(false);

        return new AuthorizationDecision(isVerified);
    }

    @Bean
    @Order(2)
    SecurityFilterChain loginSecurity(
            HttpSecurity http,
            ObjectProvider<ClientRegistrationRepository> clientRegistrations) throws Exception {
        boolean oauthConfigured = clientRegistrations.getIfAvailable() != null;
        http.cors(Customizer.withDefaults());
        if (oauthConfigured) {
            http.oauth2Login(oauth -> oauth
                    .successHandler(successHandler)
                    .failureHandler(successHandler));
        } else {
            log.warn("Google OAuth2 client credentials are not configured; /oauth2/** login disabled while /api/** JWT security remains active.");
        }
        http.authorizeHttpRequests(auth -> {
            auth.dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                    .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll();
            if (oauthConfigured) {
                auth.requestMatchers("/oauth2/**", "/login/**").permitAll();
            }
            auth.anyRequest().denyAll();
        });

        return http.build();
    }

    @Configuration
    @ConditionalOnMissingBean(ClientRegistrationRepository.class)
    @Conditional(GoogleOAuthCredentialsCondition.class)
    static class GoogleOAuthClientConfiguration {

        @Bean
        ClientRegistrationRepository clientRegistrationRepository(Environment environment) {
            String clientId = firstNonBlank(
                    environment.getProperty("app.oauth2.google.client-id"),
                    environment.getProperty("GOOGLE_CLIENT_ID"));
            String clientSecret = firstNonBlank(
                    environment.getProperty("app.oauth2.google.client-secret"),
                    environment.getProperty("GOOGLE_CLIENT_SECRET"));
            return new InMemoryClientRegistrationRepository(
                    CommonOAuth2Provider.GOOGLE.getBuilder("google")
                            .clientId(clientId)
                            .clientSecret(clientSecret)
                            .scope("openid", "profile", "email")
                            .build());
        }
    }

    static class GoogleOAuthCredentialsCondition extends SpringBootCondition {

        @Override
        public ConditionOutcome getMatchOutcome(ConditionContext context, AnnotatedTypeMetadata metadata) {
            Environment env = context.getEnvironment();
            String clientId = firstNonBlank(
                    env.getProperty("app.oauth2.google.client-id"),
                    env.getProperty("GOOGLE_CLIENT_ID"));
            String clientSecret = firstNonBlank(
                    env.getProperty("app.oauth2.google.client-secret"),
                    env.getProperty("GOOGLE_CLIENT_SECRET"));
            if (clientId != null && clientSecret != null) {
                return ConditionOutcome.match("Google OAuth2 client credentials configured");
            }
            return ConditionOutcome.noMatch("Google OAuth2 client credentials not configured");
        }
    }

    private static String firstNonBlank(String primary, String fallback) {
        if (primary != null && !primary.isBlank()) {
            return primary.trim();
        }
        if (fallback != null && !fallback.isBlank()) {
            return fallback.trim();
        }
        return null;
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(allowedOrigins);
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(List.of("*"));
        configuration.setExposedHeaders(List.of("Authorization", "Content-Disposition"));
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    private BearerTokenResolver cookieOrHeaderBearerTokenResolver() {
        DefaultBearerTokenResolver headerResolver = new DefaultBearerTokenResolver();
        return request -> {
            String headerToken = headerResolver.resolve(request);
            if (headerToken != null) {
                return headerToken;
            }
            Cookie[] cookies = request.getCookies();
            if (cookies == null) {
                return null;
            }
            for (Cookie cookie : cookies) {
                if (authCookieName.equals(cookie.getName())) {
                    String value = cookie.getValue();
                    if (value != null && !value.isBlank()) {
                        return value.trim();
                    }
                }
            }
            return null;
        };
    }

    private JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter((Jwt jwt) -> {
            String role = jwt.getClaimAsString("role");
            if (role == null || role.isBlank()) {
                return List.of();
            }
            return List.of(new SimpleGrantedAuthority("ROLE_" + role.trim().toUpperCase()));
        });
        return converter;
    }
}
