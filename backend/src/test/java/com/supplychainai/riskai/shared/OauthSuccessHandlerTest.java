package com.supplychainai.riskai.shared;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;

import com.supplychainai.riskai.supplier.AuthProvider;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierAuthenticationService;
import com.supplychainai.riskai.supplier.SupplierRole;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

class OauthSuccessHandlerTest {

    @Test
    @DisplayName("Rejects OAuth frontend redirect URIs outside configured allowed CORS origins")
    void rejectsOpenRedirectOutsideAllowedOrigins() {
        assertThrows(IllegalStateException.class, () -> new AuthCookieSupport(
                "ARGUS_ACCESS_TOKEN",
                false,
                "Lax",
                "https://evil.example.com/callback",
                "http://localhost:5173,http://localhost:3000"
        ));
    }

    @Test
    @DisplayName("Successful Google OIDC login sets HttpOnly cookie and redirects without putting JWT in URL")
    void successfulGoogleLoginSetsCookieAndRedirectsWithoutTokenInUrl() throws Exception {
        AuthCookieSupport cookieSupport = new AuthCookieSupport(
                "ARGUS_ACCESS_TOKEN",
                false,
                "Lax",
                "http://localhost:5173/",
                "http://localhost:5173,http://localhost:3000"
        );
        SupplierAuthenticationService authService = mock(SupplierAuthenticationService.class);
        JwtService jwtService = mock(JwtService.class);

        Supplier supplier = new Supplier(
                101L, "Acme Supplier", null, "supplier@example.com",
                SupplierRole.SUPPLIER, SupplierVerificationStatus.PENDING,
                "google-101", AuthProvider.GOOGLE, "google-101");
        when(authService.authenticateOrRegister(AuthProvider.GOOGLE, "google-101", "supplier@example.com", "Acme Supplier"))
                .thenReturn(supplier);
        when(jwtService.generateToken(any(Supplier.class)))
                .thenReturn(new JwtService.IssuedToken("header.payload.signature", Instant.now().plusSeconds(3600), 3600));

        OauthSuccessHandler handler = new OauthSuccessHandler(authService, jwtService, cookieSupport);

        OidcIdToken idToken = OidcIdToken.withTokenValue("google-id-token")
                .subject("google-101")
                .claim("email", "supplier@example.com")
                .claim("email_verified", true)
                .claim("name", "Acme Supplier")
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300))
                .build();
        DefaultOidcUser oidcUser = new DefaultOidcUser(
                List.of(new SimpleGrantedAuthority("ROLE_USER")), idToken);
        OAuth2AuthenticationToken authToken = new OAuth2AuthenticationToken(
                oidcUser, oidcUser.getAuthorities(), "google");

        MockHttpServletRequest request = new MockHttpServletRequest();
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authToken);

        String setCookie = response.getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        assertTrue(setCookie.contains("ARGUS_ACCESS_TOKEN=header.payload.signature"));
        assertTrue(setCookie.contains("HttpOnly"));
        assertTrue(setCookie.contains("SameSite=Lax"));

        String redirectedUrl = response.getRedirectedUrl();
        assertNotNull(redirectedUrl);
        assertTrue(redirectedUrl.startsWith("http://localhost:5173/?auth=success"));
        assertFalse(redirectedUrl.contains("header.payload.signature"));
        assertFalse(redirectedUrl.contains("google-id-token"));
        verify(authService).authenticateOrRegister(
                AuthProvider.GOOGLE, "google-101", "supplier@example.com", "Acme Supplier");
    }

    @Test
    @DisplayName("Unverified email and OAuth failures clear auth cookie and redirect with safe reason code")
    void unverifiedEmailAndFailuresRedirectWithSafeReason() throws Exception {
        AuthCookieSupport cookieSupport = new AuthCookieSupport(
                "ARGUS_ACCESS_TOKEN",
                false,
                "Lax",
                "http://localhost:5173/",
                "http://localhost:5173"
        );
        SupplierAuthenticationService authService = mock(SupplierAuthenticationService.class);
        JwtService jwtService = mock(JwtService.class);
        OauthSuccessHandler handler = new OauthSuccessHandler(authService, jwtService, cookieSupport);

        OidcIdToken idToken = OidcIdToken.withTokenValue("google-id-token")
                .subject("google-999")
                .claim("email", "unverified@example.com")
                .claim("email_verified", false)
                .claims(claims -> claims.putAll(Map.of("name", "Unverified")))
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300))
                .build();
        DefaultOidcUser oidcUser = new DefaultOidcUser(
                List.of(new SimpleGrantedAuthority("ROLE_USER")), idToken);
        OAuth2AuthenticationToken authToken = new OAuth2AuthenticationToken(
                oidcUser, oidcUser.getAuthorities(), "google");

        MockHttpServletRequest request = new MockHttpServletRequest();
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authToken);

        String setCookie = response.getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        assertTrue(setCookie.contains("Max-Age=0"));
        assertTrue(response.getRedirectedUrl().contains("auth=error"));
        assertTrue(response.getRedirectedUrl().contains("reason=unverified_email"));

        MockHttpServletResponse failureResponse = new MockHttpServletResponse();
        handler.onAuthenticationFailure(
                new MockHttpServletRequest(),
                failureResponse,
                new OAuth2AuthenticationException(new OAuth2Error("access_denied")));
        assertTrue(failureResponse.getRedirectedUrl().contains("auth=error"));
        assertTrue(failureResponse.getRedirectedUrl().contains("reason=access_denied"));
    }
}
