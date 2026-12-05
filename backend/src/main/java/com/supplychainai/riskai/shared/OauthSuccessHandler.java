package com.supplychainai.riskai.shared;

import java.io.IOException;
import java.util.Locale;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.stereotype.Component;

import com.supplychainai.riskai.supplier.AuthProvider;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierAuthenticationService;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

@Component
public class OauthSuccessHandler implements AuthenticationSuccessHandler, AuthenticationFailureHandler {

    private static final Logger log = LoggerFactory.getLogger(OauthSuccessHandler.class);

    private final SupplierAuthenticationService supplierAuthService;
    private final JwtService jwtService;
    private final AuthCookieSupport authCookieSupport;

    public OauthSuccessHandler(
            SupplierAuthenticationService supplierAuthService,
            JwtService jwtService,
            AuthCookieSupport authCookieSupport) {
        this.supplierAuthService = supplierAuthService;
        this.jwtService = jwtService;
        this.authCookieSupport = authCookieSupport;
    }

    @Override
    public void onAuthenticationSuccess(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication authentication)
            throws IOException, ServletException {

        try {
            if (!(authentication instanceof OAuth2AuthenticationToken oauthToken)
                    || !(authentication.getPrincipal() instanceof OidcUser oidcUser)) {
                throw new OAuth2AuthenticationException(
                        new OAuth2Error("unsupported_identity"),
                        "Only OIDC authentication is supported");
            }

            String registrationId = oauthToken.getAuthorizedClientRegistrationId();
            AuthProvider authProvider = switch (registrationId.toLowerCase(Locale.ROOT)) {
                case "google" -> AuthProvider.GOOGLE;
                default -> throw new OAuth2AuthenticationException(
                        new OAuth2Error("unsupported_provider"),
                        "Unsupported identity provider: " + registrationId);
            };

            String externalId = oidcUser.getSubject();
            String email = oidcUser.getEmail();
            String name = oidcUser.getFullName();

            if (email == null || email.isBlank()) {
                Object emailClaim = oidcUser.getClaims().get("email");
                Object usernameClaim = oidcUser.getClaims().get("preferred_username");
                if (emailClaim instanceof String value && !value.isBlank()) {
                    email = value;
                } else if (usernameClaim instanceof String value && value.contains("@")) {
                    email = value;
                }
            }

            if (authProvider == AuthProvider.GOOGLE) {
                Object verified = oidcUser.getClaims().get("email_verified");
                if (Boolean.FALSE.equals(verified)) {
                    throw new OAuth2AuthenticationException(
                            new OAuth2Error("unverified_email"),
                            "Google email must be verified");
                }
            }

            if (name == null || name.isBlank()) {
                Object nameClaim = oidcUser.getClaims().get("name");
                name = nameClaim instanceof String value ? value : email;
            }

            Supplier supplier = supplierAuthService.authenticateOrRegister(
                    authProvider, externalId, email, name);

            JwtService.IssuedToken token = jwtService.generateToken(supplier);

            clearTransientOauthSession(request);

            response.addHeader(HttpHeaders.SET_COOKIE,
                    authCookieSupport.createAuthCookie(request, token.accessToken(), token.expiresInSeconds()).toString());
            response.sendRedirect(authCookieSupport.buildSuccessRedirectUrl());
        } catch (OAuth2AuthenticationException ex) {
            log.warn("OAuth2 authentication post-processing rejected: {}", ex.getError().getErrorCode());
            redirectWithFailure(request, response, ex.getError().getErrorCode());
        } catch (IllegalArgumentException ex) {
            log.warn("Unsupported OAuth2 provider during callback: {}", ex.getMessage());
            redirectWithFailure(request, response, "unsupported_provider");
        } catch (Exception ex) {
            log.error("Unexpected failure completing OAuth2 callback", ex);
            redirectWithFailure(request, response, "authentication_failed");
        }
    }

    @Override
    public void onAuthenticationFailure(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException exception)
            throws IOException, ServletException {
        String reason = "oauth_failed";
        if (exception instanceof OAuth2AuthenticationException oauthEx
                && oauthEx.getError() != null
                && oauthEx.getError().getErrorCode() != null) {
            reason = oauthEx.getError().getErrorCode();
        }
        log.warn("OAuth2 login failed with reason [{}]", reason);
        redirectWithFailure(request, response, reason);
    }

    private void redirectWithFailure(
            HttpServletRequest request,
            HttpServletResponse response,
            String reason) throws IOException {
        clearTransientOauthSession(request);
        response.addHeader(HttpHeaders.SET_COOKIE, authCookieSupport.clearAuthCookie(request).toString());
        response.sendRedirect(authCookieSupport.buildErrorRedirectUrl(reason));
    }

    private void clearTransientOauthSession(HttpServletRequest request) {
        SecurityContextHolder.clearContext();
        HttpSession session = request != null ? request.getSession(false) : null;
        if (session != null) {
            try {
                session.invalidate();
            } catch (IllegalStateException ignored) {
                // Already invalidated
            }
        }
    }
}
