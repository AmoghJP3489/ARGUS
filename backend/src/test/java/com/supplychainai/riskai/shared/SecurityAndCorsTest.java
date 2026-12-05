package com.supplychainai.riskai.shared;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.redirectedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.FileNotFoundException;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.bson.types.ObjectId;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.FilterType;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import com.supplychainai.riskai.causal.CausalSimulatorService;
import com.supplychainai.riskai.causal.dto.IndiaCorridorAlert;
import com.supplychainai.riskai.causal.dto.LeverBreakdown;
import com.supplychainai.riskai.causal.dto.ScenarioUsed;
import com.supplychainai.riskai.causal.dto.SimulateSwitchResponse;
import com.supplychainai.riskai.causal.dto.WeatherMode;
import com.supplychainai.riskai.causal.internal.CausalModelRegistry;
import com.supplychainai.riskai.causal.internal.CausalSimulatorController;
import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.internal.DocsPortalController;
import com.supplychainai.riskai.document.internal.DocsStorageService;
import com.supplychainai.riskai.document.internal.DocsUploadService;
import com.supplychainai.riskai.document.internal.DocumentExtractionConfig;
import com.supplychainai.riskai.risk.RiskResponse;
import com.supplychainai.riskai.risk.RiskService;
import com.supplychainai.riskai.risk.internal.RiskController;
import com.supplychainai.riskai.risk.internal.RiskScheduler;
import com.supplychainai.riskai.supplier.AuthProvider;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierRole;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.internal.SupplierController;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.Cookie;

@WebMvcTest(
    controllers = {
        CausalSimulatorController.class,
        RiskController.class,
        SupplierController.class,
        DocsPortalController.class,
        AuthSessionController.class,
        SecurityAndCorsTest.TestProbeController.class
    },
    excludeFilters = @ComponentScan.Filter(
        type = FilterType.ASSIGNABLE_TYPE,
        classes = {
            DatabaseConfig.class,
            RedisConfiguration.class,
            RiskScheduler.class,
            ThreadConfig.class,
            DocumentExtractionConfig.class
        }
    )
)
@Import({
    SecurityConfig.class,
    JwtConfig.class,
    JwtService.class,
    AuthCookieSupport.class,
    SecurityAndCorsTest.TestProbeController.class
})
@EnableWebSecurity
class SecurityAndCorsTest {

    private static final String TEST_ISSUER = "https://argus.example.com";
    private static final String TEST_JWT_SECRET_BASE64;

    static {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        TEST_JWT_SECRET_BASE64 = Base64.getEncoder().encodeToString(key);
    }

    @DynamicPropertySource
    static void registerTestProperties(DynamicPropertyRegistry registry) {
        registry.add("security.jwt.secret-base64", () -> TEST_JWT_SECRET_BASE64);
        registry.add("security.jwt.issuer", () -> TEST_ISSUER);
        registry.add("security.jwt.expiration-seconds", () -> "3600");
        registry.add("app.cors.allowed-origins", () -> "http://localhost:5173,http://localhost:3000");
        registry.add("spring.security.oauth2.client.registration.google.client-id", () -> "test-client-id");
        registry.add("spring.security.oauth2.client.registration.google.client-secret", () -> "test-client-secret");
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JwtService jwtService;

    @Autowired
    private JwtEncoder jwtEncoder;

    @MockitoBean
    private OauthSuccessHandler oauthSuccessHandler;

    @MockitoBean
    private ClientRegistrationRepository clientRegistrationRepository;

    @MockitoBean
    private SupplierRepository supplierRepository;

    @MockitoBean
    private CausalSimulatorService causalSimulatorService;

    @MockitoBean
    private CausalModelRegistry causalModelRegistry;

    @MockitoBean
    private RiskService riskService;

    @MockitoBean
    private DocsUploadService docsUploadService;

    @MockitoBean
    private DocsStorageService docsStorageService;

    private Supplier pendingSupplier;
    private Supplier verifiedSupplier;
    private String sampleDocId;
    private String missingDocId;
    private String unsafeFilenameDocId;

    @RestController
    static class TestProbeController {
        @GetMapping("/error")
        public Map<String, String> errorProbe() {
            return Map.of("status", "error_dispatched");
        }

        @GetMapping("/api/admin/users")
        public Map<String, String> adminOnlyProbe() {
            return Map.of("status", "admin_ok");
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        pendingSupplier = new Supplier(
                101L,
                "Pending Logistics Ltd.",
                "Mumbai",
                "pending@example.com",
                SupplierRole.SUPPLIER,
                SupplierVerificationStatus.PENDING,
                "google-101",
                AuthProvider.GOOGLE,
                "google-101"
        );

        verifiedSupplier = new Supplier(
                202L,
                "Verified Logistics Ltd.",
                "Bengaluru",
                "verified@example.com",
                SupplierRole.SUPPLIER,
                SupplierVerificationStatus.VERIFIED,
                "google-202",
                AuthProvider.GOOGLE,
                "google-202"
        );

        when(supplierRepository.findById(101L)).thenReturn(Optional.of(pendingSupplier));
        when(supplierRepository.findById(202L)).thenReturn(Optional.of(verifiedSupplier));

        when(causalModelRegistry.getModelVersion()).thenReturn("1.0.0");
        when(causalModelRegistry.getCorridorCount()).thenReturn(166);
        when(causalSimulatorService.simulateSwitch(any())).thenReturn(new SimulateSwitchResponse(
                "1.0.0",
                -1.5,
                0.2,
                -1.9,
                -1.1,
                true,
                new LeverBreakdown(-1.0, -0.5, 800.0, 100.0, true, false),
                new ScenarioUsed(WeatherMode.MANUAL, 0.0, 0.0, false, 100.0, false),
                new IndiaCorridorAlert("Gujarat -> Karnataka", "Karnataka -> Karnataka", true, 120.0, 0.3, 45.0, 0.1, 0.0, 0.0),
                "Switch recommended"
        ));

        when(riskService.getRiskScore()).thenReturn(List.of(
                new RiskResponse("Port congestion alert", 72, "HIGH", "Direct port congestion impact")
        ));
        when(riskService.getRiskScore(any())).thenReturn(List.of(
                new RiskResponse("Port congestion alert", 72, "HIGH", "Direct port congestion impact")
        ));
        when(riskService.getQ()).thenReturn(new RiskService.Response(List.of(new RiskService.Query("port delay"))));
        when(riskService.getQ(any())).thenReturn(new RiskService.Response(List.of(new RiskService.Query("port delay"))));
        when(riskService.fetch()).thenReturn(List.of());
        when(riskService.fetch(any())).thenReturn(List.of());

        ObjectId docId = new ObjectId();
        sampleDocId = docId.toHexString();
        DocumentMetadata metadata = new DocumentMetadata(
                docId,
                "gst-cert.pdf",
                "2026/12/03/sample.pdf",
                "application/pdf",
                "101",
                "Pending Logistics Ltd.",
                16L,
                Instant.now()
        );
        when(docsUploadService.uploadDocs(any(), any(), any())).thenReturn(metadata);
        when(docsUploadService.getDocumentMetadata(docId)).thenReturn(metadata);
        when(docsUploadService.listSupplierDocuments("101", 0, 20))
                .thenReturn(new PageImpl<>(List.of(metadata), PageRequest.of(0, 20), 1));
        when(docsStorageService.loadAsResource("2026/12/03/sample.pdf"))
                .thenReturn(new ByteArrayResource("pdf-bytes".getBytes(StandardCharsets.UTF_8)));

        ObjectId missingId = new ObjectId();
        missingDocId = missingId.toHexString();
        when(docsUploadService.getDocumentMetadata(missingId))
                .thenThrow(new FileNotFoundException("Requested file not found"));
        when(docsUploadService.deleteSupplierDocument(docId, "101")).thenReturn(metadata);
        when(docsUploadService.deleteSupplierDocument(docId, "202"))
                .thenThrow(new SecurityException("You do not have access to this document"));
        when(docsUploadService.deleteSupplierDocument(missingId, "101"))
                .thenThrow(new FileNotFoundException("Requested file not found"));

        ObjectId unsafeId = new ObjectId();
        unsafeFilenameDocId = unsafeId.toHexString();
        DocumentMetadata unsafeMetadata = new DocumentMetadata(
                unsafeId,
                "../../evil\r\nX-Injected: true; \"gst\".pdf",
                "2026/12/03/unsafe.pdf",
                "application/pdf",
                "101",
                "Pending Logistics Ltd.",
                16L,
                Instant.now()
        );
        when(docsUploadService.getDocumentMetadata(unsafeId)).thenReturn(unsafeMetadata);
        when(docsStorageService.loadAsResource("2026/12/03/unsafe.pdf"))
                .thenReturn(new ByteArrayResource("unsafe-pdf-bytes".getBytes(StandardCharsets.UTF_8)));

        ClientRegistration googleReg = ClientRegistration.withRegistrationId("google")
                .clientId("test-client")
                .clientSecret("test-secret")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
                .scope("openid", "profile", "email")
                .authorizationUri("https://accounts.google.com/o/oauth2/v2/auth")
                .tokenUri("https://oauth2.googleapis.com/token")
                .build();
        when(clientRegistrationRepository.findByRegistrationId("google")).thenReturn(googleReg);
    }

    private String issueTokenWithRole(String subject, String roleClaim, SupplierVerificationStatus statusClaim) {
        Instant now = Instant.now();
        JwtClaimsSet.Builder claims = JwtClaimsSet.builder()
                .issuer(TEST_ISSUER)
                .subject(subject)
                .issuedAt(now)
                .expiresAt(now.plusSeconds(3600))
                .id(UUID.randomUUID().toString())
                .claim("email", "user@example.com")
                .claim("name", "Test User");
        if (roleClaim != null) {
            claims.claim("role", roleClaim);
        }
        if (statusClaim != null) {
            claims.claim("verificationStatus", statusClaim.name());
        }
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).type("JWT").build();
        return jwtEncoder.encode(JwtEncoderParameters.from(header, claims.build())).getTokenValue();
    }

    private String validSimulateSwitchPayload() {
        return """
            {
              "buyer": { "supplierId": "b1", "name": "Bengaluru Hub", "city": "Bengaluru", "state": "Karnataka", "lat": 12.9716, "lon": 77.5946 },
              "supplierA": { "supplierId": "a1", "name": "Supplier A", "city": "Ahmedabad", "state": "Gujarat", "lat": 23.0225, "lon": 72.5714 },
              "supplierB": { "supplierId": "b2", "name": "Supplier B", "city": "Hubballi", "state": "Karnataka", "lat": 15.3647, "lon": 75.1240 },
              "cargoWeightKg": 150.0,
              "isQ4Peak": false,
              "weatherMode": "MANUAL",
              "originRain3dMm": 0.0,
              "destRain3dMm": 0.0
            }
            """;
    }

    @Test
    @DisplayName("1. Public causal health endpoint is accessible without authentication")
    void publicCausalHealthAllowed() throws Exception {
        mockMvc.perform(get("/api/causal/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.modelVersion").value("1.0.0"))
                .andExpect(jsonPath("$.corridorsLoaded").value(166));
    }

    @Test
    @DisplayName("2. Unauthenticated access to risk and causal simulation endpoints returns 401")
    void unauthenticatedProtectedEndpointsReturn401() throws Exception {
        mockMvc.perform(get("/api/risk")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/risk/query")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/risk/async")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/risk/automate")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/supplier/me")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId)).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/causal/simulate-switch")
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("3. Pending supplier can access onboarding endpoints (/api/supplier/me and doc upload)")
    void pendingSupplierCanAccessOnboardingEndpoints() throws Exception {
        String pendingToken = jwtService.generateToken(pendingSupplier).accessToken();

        mockMvc.perform(get("/api/supplier/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.verificationStatus").value("PENDING"));

        MockMultipartFile file = new MockMultipartFile(
                "file", "gst-cert.pdf", "application/pdf", "pdf".getBytes(StandardCharsets.UTF_8));
        mockMvc.perform(multipart("/api/supplier/docs/upload")
                .file(file)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.supId").value("101"));

        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("gst-cert.pdf")));
    }

    @Test
    @DisplayName("4. Pending supplier is denied (403) on risk and causal simulation endpoints")
    void pendingSupplierDeniedOnRiskAndCausalSimulation() throws Exception {
        String pendingToken = jwtService.generateToken(pendingSupplier).accessToken();

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/risk/query")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/causal/simulate-switch")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + pendingToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("5. Verified supplier can access risk and causal simulation endpoints")
    void verifiedSupplierAllowedOnRiskAndCausalSimulation() throws Exception {
        String verifiedToken = jwtService.generateToken(verifiedSupplier).accessToken();

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + verifiedToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].riskScore").value(72));

        mockMvc.perform(post("/api/causal/simulate-switch")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + verifiedToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitDaysDelta").value(-1.5));
    }

    @Test
    @DisplayName("6. Authoritative DB verification status overrides stale JWT verificationStatus claim")
    void databaseVerificationStatusOverridesStaleJwtClaim() throws Exception {
        // Token was issued while PENDING, then supplier becomes VERIFIED in DB
        String stalePendingToken = issueTokenWithRole("101", "SUPPLIER", SupplierVerificationStatus.PENDING);
        pendingSupplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + stalePendingToken))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/causal/simulate-switch")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + stalePendingToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isOk());

        // Token claims VERIFIED, but supplier was reverted/rejected in DB -> must be 403
        String staleVerifiedToken = issueTokenWithRole("202", "SUPPLIER", SupplierVerificationStatus.VERIFIED);
        verifiedSupplier.setVerificationStatus(SupplierVerificationStatus.REJECTED);

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + staleVerifiedToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/causal/simulate-switch")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + staleVerifiedToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("7. Incorrect or missing JWT role is denied (403) and supplier cannot access /api/admin/users")
    void incorrectOrMissingRoleDenied() throws Exception {
        String buyerToken = issueTokenWithRole("202", "BUYER", SupplierVerificationStatus.VERIFIED);
        String missingRoleToken = issueTokenWithRole("202", null, SupplierVerificationStatus.VERIFIED);
        String verifiedSupplierToken = jwtService.generateToken(verifiedSupplier).accessToken();

        mockMvc.perform(get("/api/supplier/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/risk")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + missingRoleToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/admin/users")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + verifiedSupplierToken))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("12. Document download authorization, validation, missing-doc 404, and filename sanitization")
    void documentDownloadAuthorizationAndValidation() throws Exception {
        String ownerPendingToken = jwtService.generateToken(pendingSupplier).accessToken();
        String otherSupplierToken = jwtService.generateToken(verifiedSupplier).accessToken();
        String adminToken = issueTokenWithRole("999", "ADMIN", null);

        // 1. Owning PENDING supplier downloads own document -> 200 OK
        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("gst-cert.pdf")))
                .andExpect(content().string("pdf-bytes"));

        // 2. Different authenticated supplier receives 403 Forbidden (not 401)
        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherSupplierToken))
                .andExpect(status().isForbidden());

        // 3. Authenticated ADMIN can download any supplier's document -> 200 OK
        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("gst-cert.pdf")))
                .andExpect(content().string("pdf-bytes"));

        // 4. Anonymous download receives 401 Unauthorized
        mockMvc.perform(get("/api/admin/docs/download/" + sampleDocId))
                .andExpect(status().isUnauthorized());

        // 5. Invalid ObjectId returns 400 Bad Request without calling metadata service
        clearInvocations(docsUploadService);
        mockMvc.perform(get("/api/admin/docs/download/not-a-valid-object-id")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isBadRequest());
        verify(docsUploadService, never()).getDocumentMetadata(any(ObjectId.class));

        // 6. Valid ObjectId for missing document returns 404 Not Found
        mockMvc.perform(get("/api/admin/docs/download/" + missingDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isNotFound());

        // 7. Other /api/admin/** routes remain restricted to ADMIN
        mockMvc.perform(get("/api/admin/users")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/admin/users")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherSupplierToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/admin/users")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("admin_ok"));

        // 8. Unusual filename with CR/LF and traversal is sanitized in Content-Disposition
        mockMvc.perform(get("/api/admin/docs/download/" + unsafeFilenameDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("attachment")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, not(containsString("\r"))))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, not(containsString("\n"))))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, not(containsString(".."))));
    }

    @Test
    @DisplayName("8. CORS preflight from allowed Vite origin succeeds with credentials and exposed headers")
    void corsPreflightFromAllowedOriginSucceeds() throws Exception {
        mockMvc.perform(options("/api/risk")
                .header(HttpHeaders.ORIGIN, "http://localhost:5173")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization,Content-Type"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:5173"))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, containsString("Authorization")))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, containsString("Content-Disposition")));

        mockMvc.perform(options("/api/causal/simulate-switch")
                .header(HttpHeaders.ORIGIN, "http://localhost:3000")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:3000"))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"));
    }

    @Test
    @DisplayName("9. CORS preflight from disallowed origin is rejected")
    void corsPreflightFromDisallowedOriginRejected() throws Exception {
        mockMvc.perform(options("/api/causal/health")
                .header(HttpHeaders.ORIGIN, "https://evil.example.com")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    @DisplayName("10. Non-API catch-all blocks unknown/legacy routes (redirects to /login) while permitting OAuth2 login")
    void nonApiCatchAllAndOauthRoutes() throws Exception {
        mockMvc.perform(get("/unknown-route"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login"));
        mockMvc.perform(get("/risk"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login"));
        mockMvc.perform(get("/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection())
                .andExpect(header().string(HttpHeaders.LOCATION,
                        containsString("https://accounts.google.com/o/oauth2/v2/auth")));
    }

    @Test
    @DisplayName("11. External /error request is blocked while internal DispatcherType.ERROR forward is permitted")
    void errorDispatcherHandledSafely() throws Exception {
        mockMvc.perform(get("/error"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login"));

        mockMvc.perform(get("/error").with(request -> {
            request.setDispatcherType(DispatcherType.ERROR);
            return request;
        }))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("error_dispatched"));
    }

    @Test
    @DisplayName("Coordinate validation rejects out-of-range latitude/longitude with 400 Bad Request")
    void causalCoordinateValidationRejectsOutOfRange() throws Exception {
        String verifiedToken = jwtService.generateToken(verifiedSupplier).accessToken();
        String invalidLatPayload = """
            {
              "buyer": { "supplierId": "b1", "name": "Bengaluru Hub", "city": "Bengaluru", "state": "Karnataka", "lat": 95.0, "lon": 77.5946 },
              "supplierA": { "supplierId": "a1", "name": "Supplier A", "city": "Ahmedabad", "state": "Gujarat", "lat": 23.0225, "lon": 72.5714 },
              "supplierB": { "supplierId": "b2", "name": "Supplier B", "city": "Hubballi", "state": "Karnataka", "lat": 15.3647, "lon": 75.1240 },
              "cargoWeightKg": 150.0,
              "isQ4Peak": false,
              "weatherMode": "MANUAL"
            }
            """;

        mockMvc.perform(post("/api/causal/simulate-switch")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + verifiedToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(invalidLatPayload))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Upload endpoint accepts lowercase supplier role claim and returns structured JSON errors")
    void uploadAcceptsCaseInsensitiveRoleAndReturnsStructuredErrors() throws Exception {
        String lowercaseRoleToken = issueTokenWithRole("101", "supplier", SupplierVerificationStatus.PENDING);
        MockMultipartFile validFile = new MockMultipartFile(
                "file", "gst-cert.pdf", "application/pdf", "%PDF-1.4\ntest".getBytes(StandardCharsets.UTF_8));

        mockMvc.perform(multipart("/api/supplier/docs/upload")
                .file(validFile)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + lowercaseRoleToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.docId").value(sampleDocId))
                .andExpect(jsonPath("$.supId").value("101"))
                .andExpect(jsonPath("$.supName").value("Pending Logistics Ltd."));

        when(docsUploadService.uploadDocs(any(), any(), any()))
                .thenThrow(new IllegalArgumentException("Unsupported or invalid file content type: text/html"));

        MockMultipartFile badFile = new MockMultipartFile(
                "file", "bad.pdf", "application/pdf", "<html></html>".getBytes(StandardCharsets.UTF_8));

        mockMvc.perform(multipart("/api/supplier/docs/upload")
                .file(badFile)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + lowercaseRoleToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("invalid_upload"))
                .andExpect(jsonPath("$.message").value("Unsupported or invalid file content type: text/html"));

        doThrow(new java.io.IOException("Disk full"))
                .when(docsUploadService).uploadDocs(any(), any(), any());

        mockMvc.perform(multipart("/api/supplier/docs/upload")
                .file(badFile)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + lowercaseRoleToken))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.error").value("upload_failed"))
                .andExpect(jsonPath("$.message").value("Failed to store uploaded document"));
    }

    @Test
    @DisplayName("Supplier document listing & status enforce ownership and omit raw extracted text")
    void supplierDocumentListingAndStatusEnforceOwnership() throws Exception {
        String ownerPendingToken = jwtService.generateToken(pendingSupplier).accessToken();
        String otherSupplierToken = jwtService.generateToken(verifiedSupplier).accessToken();

        mockMvc.perform(get("/api/supplier/docs"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/supplier/docs")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].docId").value(sampleDocId))
                .andExpect(jsonPath("$.items[0].fileName").value("gst-cert.pdf"))
                .andExpect(jsonPath("$.items[0].extractionStatus").value("PENDING"))
                .andExpect(jsonPath("$.items[0].extractedText").doesNotExist())
                .andExpect(jsonPath("$.totalElements").value(1));

        mockMvc.perform(get("/api/supplier/docs/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.docId").value(sampleDocId))
                .andExpect(jsonPath("$.extractedText").doesNotExist());

        mockMvc.perform(get("/api/supplier/docs/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherSupplierToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/supplier/docs/" + missingDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/supplier/docs/invalid-id")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("invalid_document_id"));
    }

    @Test
    @DisplayName("Supplier document deletion enforces ownership, CSRF on cookies, validation, and 404")
    void supplierDocumentDeletionEnforcesOwnershipAndCsrf() throws Exception {
        String ownerPendingToken = jwtService.generateToken(pendingSupplier).accessToken();
        String otherSupplierToken = jwtService.generateToken(verifiedSupplier).accessToken();

        mockMvc.perform(delete("/api/supplier/docs/" + sampleDocId))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(delete("/api/supplier/docs/" + sampleDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherSupplierToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/supplier/docs/" + missingDocId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("document_not_found"));

        mockMvc.perform(delete("/api/supplier/docs/not-an-object-id")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerPendingToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("invalid_document_id"));

        Cookie authCookie = new Cookie(AuthCookieSupport.DEFAULT_COOKIE_NAME, ownerPendingToken);
        mockMvc.perform(delete("/api/supplier/docs/" + sampleDocId)
                .cookie(authCookie))
                .andExpect(status().isForbidden());

        MvcResult csrfResult = mockMvc.perform(get("/api/auth/csrf").cookie(authCookie))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrfCookie = csrfResult.getResponse().getCookie("XSRF-TOKEN");
        String csrfToken = xsrfCookie != null ? xsrfCookie.getValue()
                : com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                        .readTree(csrfResult.getResponse().getContentAsString())
                        .path("token").asText();
        Cookie effectiveXsrfCookie = xsrfCookie != null ? xsrfCookie : new Cookie("XSRF-TOKEN", csrfToken);

        mockMvc.perform(delete("/api/supplier/docs/" + sampleDocId)
                .cookie(authCookie, effectiveXsrfCookie)
                .header("X-XSRF-TOKEN", csrfToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.docId").value(sampleDocId))
                .andExpect(jsonPath("$.status").value("deleted"));

        verify(docsUploadService).deleteSupplierDocument(new ObjectId(sampleDocId), "101");
    }

    @Test
    @DisplayName("HttpOnly auth cookie authenticates API routes, enforces CSRF on mutations, omits external IDs, and logout clears cookie")
    void cookieAuthSafeProfileAndLogout() throws Exception {
        String verifiedToken = jwtService.generateToken(verifiedSupplier).accessToken();
        Cookie authCookie = new Cookie(AuthCookieSupport.DEFAULT_COOKIE_NAME, verifiedToken);

        mockMvc.perform(get("/api/supplier/me").cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.supplierId").value(202))
                .andExpect(jsonPath("$.name").value("Verified Logistics Ltd."))
                .andExpect(jsonPath("$.verificationStatus").value("VERIFIED"))
                .andExpect(jsonPath("$.googleId").doesNotExist())
                .andExpect(jsonPath("$.externalId").doesNotExist());

        mockMvc.perform(get("/api/risk").cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].riskScore").value(72));

        // Cookie-authenticated state-changing requests without CSRF token must be rejected (403)
        mockMvc.perform(post("/api/causal/simulate-switch")
                .cookie(authCookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/auth/logout").cookie(authCookie))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/causal/simulate-switch")
                .cookie(authCookie, new Cookie("XSRF-TOKEN", "expected-csrf"))
                .header("X-XSRF-TOKEN", "wrong-csrf")
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("invalid_csrf"));

        // Cookie-authenticated POST with valid XSRF-TOKEN cookie & header succeeds
        MvcResult csrfResult = mockMvc.perform(get("/api/auth/csrf").cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.headerName").value("X-XSRF-TOKEN"))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn();

        Cookie xsrfCookie = csrfResult.getResponse().getCookie("XSRF-TOKEN");
        String csrfToken = xsrfCookie != null ? xsrfCookie.getValue()
                : com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                        .readTree(csrfResult.getResponse().getContentAsString())
                        .path("token").asText();
        Cookie effectiveXsrfCookie = xsrfCookie != null ? xsrfCookie : new Cookie("XSRF-TOKEN", csrfToken);

        mockMvc.perform(post("/api/causal/simulate-switch")
                .cookie(authCookie, effectiveXsrfCookie)
                .header("X-XSRF-TOKEN", csrfToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(validSimulateSwitchPayload()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitDaysDelta").value(-1.5));

        mockMvc.perform(post("/api/auth/logout")
                .cookie(authCookie, effectiveXsrfCookie)
                .header("X-XSRF-TOKEN", csrfToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("logged_out"))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("ARGUS_ACCESS_TOKEN=")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("Max-Age=0")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("HttpOnly")));
    }

    @Test
    @DisplayName("17. Google OAuth2 client registration activates only when both client-id and secret are non-blank")
    void googleOAuthRegistrationRequiresBothNonBlankCredentials() {
        SecurityConfig.GoogleOAuthCredentialsCondition condition =
                new SecurityConfig.GoogleOAuthCredentialsCondition();
        org.springframework.context.annotation.ConditionContext context =
                mock(org.springframework.context.annotation.ConditionContext.class);
        org.springframework.core.type.AnnotatedTypeMetadata metadata =
                mock(org.springframework.core.type.AnnotatedTypeMetadata.class);

        org.springframework.mock.env.MockEnvironment emptyEnv =
                new org.springframework.mock.env.MockEnvironment()
                        .withProperty("app.oauth2.google.client-id", "")
                        .withProperty("app.oauth2.google.client-secret", "");
        when(context.getEnvironment()).thenReturn(emptyEnv);
        assertFalse(condition.getMatchOutcome(context, metadata).isMatch());

        org.springframework.mock.env.MockEnvironment partialEnv =
                new org.springframework.mock.env.MockEnvironment()
                        .withProperty("GOOGLE_CLIENT_ID", "client-only")
                        .withProperty("GOOGLE_CLIENT_SECRET", " ");
        when(context.getEnvironment()).thenReturn(partialEnv);
        assertFalse(condition.getMatchOutcome(context, metadata).isMatch());

        org.springframework.mock.env.MockEnvironment configuredEnv =
                new org.springframework.mock.env.MockEnvironment()
                        .withProperty("GOOGLE_CLIENT_ID", "real-id")
                        .withProperty("GOOGLE_CLIENT_SECRET", "real-secret");
        when(context.getEnvironment()).thenReturn(configuredEnv);
        assertTrue(condition.getMatchOutcome(context, metadata).isMatch());

        ClientRegistrationRepository repository =
                new SecurityConfig.GoogleOAuthClientConfiguration().clientRegistrationRepository(configuredEnv);
        ClientRegistration google = repository.findByRegistrationId("google");
        assertNotNull(google);
        assertEquals("real-id", google.getClientId());
        assertEquals("{baseUrl}/{action}/oauth2/code/{registrationId}", google.getRedirectUri());
        assertTrue(google.getScopes().containsAll(List.of("openid", "profile", "email")));
    }
}
