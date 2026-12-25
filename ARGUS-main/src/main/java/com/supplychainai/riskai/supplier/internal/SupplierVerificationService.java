package com.supplychainai.riskai.supplier.internal;

import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import com.supplychainai.riskai.shared.RedisService;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.internal.CorporateIdentifierExtractor.CorporateIdentifiers;
import com.supplychainai.riskai.supplier.internal.CorporateIdentifierExtractor.GstinExtraction;
import com.supplychainai.riskai.supplier.internal.GstRegistryLookupService.GstRecord;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService.McaCompanyRecord;

/**
 * Verifies a supplier against the MCA registered-companies dataset using the CIN printed on
 * the uploaded document. The registry row is authoritative: on a match the supplier's name is
 * replaced by the registered company name. Companies present in the registry but not active
 * (struck off, under strike-off, amalgamated) are rejected with the registry status as reason.
 */
@Service
public class SupplierVerificationService {

    private static final Logger log = LoggerFactory.getLogger(SupplierVerificationService.class);

    /**
     * Only used to flag a large difference between the profile name and the registry name in the
     * logs. The CIN match is the identity proof, so a name difference does not block verification.
     */
    private static final double NAME_DIFFERENCE_ALERT_THRESHOLD = 0.85;

    private final SupplierRepository supplierRepository;
    private final McaCsvLookupService mcaCsvLookupService;
    private final GstRegistryLookupService gstRegistryLookupService;
    private final FuzzyNameMatcher nameMatcher;
    private final RedisService redisService;

    @Autowired
    public SupplierVerificationService(
            SupplierRepository supplierRepository,
            McaCsvLookupService mcaCsvLookupService,
            GstRegistryLookupService gstRegistryLookupService,
            FuzzyNameMatcher nameMatcher,
            RedisService redisService) {
        this.supplierRepository = supplierRepository;
        this.mcaCsvLookupService = mcaCsvLookupService;
        this.gstRegistryLookupService = gstRegistryLookupService;
        this.nameMatcher = nameMatcher;
        this.redisService = redisService;
    }

    public SupplierVerificationService(
            SupplierRepository supplierRepository,
            McaCsvLookupService mcaCsvLookupService,
            GstRegistryLookupService gstRegistryLookupService,
            FuzzyNameMatcher nameMatcher) {
        this(supplierRepository, mcaCsvLookupService, gstRegistryLookupService, nameMatcher, null);
    }

    public SupplierVerificationService(
            SupplierRepository supplierRepository,
            McaCsvLookupService mcaCsvLookupService,
            FuzzyNameMatcher nameMatcher) {
        this(supplierRepository, mcaCsvLookupService, new GstRegistryLookupService(""), nameMatcher);
    }

    @Transactional
    public Optional<Supplier> verifyFromExtractedText(Long supplierId, String extractedText) {
        if (supplierId == null) {
            return Optional.empty();
        }

        Supplier supplier = supplierRepository.findById(supplierId).orElse(null);
        if (supplier == null) {
            log.warn("Supplier [{}] not found; skipping verification", supplierId);
            return Optional.empty();
        }

        String previousGstin = supplier.getGstin();
        CorporateIdentifiers identifiers = CorporateIdentifierExtractor.extract(extractedText);
        GstinExtraction gstinExtraction = CorporateIdentifierExtractor.extractSellerGstin(extractedText);
        identifiers.cin().ifPresent(supplier::setCin);

        if (gstinExtraction.sellerGstin().isPresent()) {
            String gstin = gstinExtraction.sellerGstin().get();
            supplier.setGstin(gstin);
            Optional<GstRecord> gstRowOpt = gstRegistryLookupService.findByGstin(gstin);
            if (gstRowOpt.isEmpty()) {
                return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                        "GSTIN " + gstin + " not found in GST registry"));
            }

            GstRecord gstRecord = gstRowOpt.get();
            if (!gstRecord.isActive()) {
                return Optional.of(settle(supplier, SupplierVerificationStatus.REJECTED,
                        "GST registry status: " + gstRecord.status()));
            }

            boolean gstinChanged = StringUtils.hasText(previousGstin)
                    && !previousGstin.trim().equalsIgnoreCase(gstin);
            if (gstinChanged) {
                supplier.setGoods(null);
                supplier.setAddress(null);
                supplier.setRiskScore(null);
                supplier.setRiskLevel(null);
                supplier.setRiskUpdatedAt(null);
                if (identifiers.cin().isEmpty()) {
                    supplier.setCin(null);
                }
                if (redisService != null) {
                    redisService.delete("qwenResponse:" + supplierId);
                    redisService.deleteByPattern("qwenResponse:" + supplierId + ":*");
                }
                log.info("Supplier [{}] GSTIN changed from {} to {}; cleared prior goods, address, risk score, and Redis query cache",
                        supplierId, previousGstin, gstin);
            }

            supplier.setGstin(gstin);
            if (StringUtils.hasText(gstRecord.legalName())) {
                supplier.setName(gstRecord.legalName().trim());
            }
            supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);
            supplier.setVerificationReason("GST registry match: " + gstRecord.legalName() + " (" + gstin + ")");

            Supplier saved = supplierRepository.save(supplier);
            log.info("Supplier [{}] VERIFIED against GST registry as '{}'", supplierId, saved.getName());
            return Optional.of(saved);
        }

        if (gstinExtraction.hadBuyerOnlyGstin()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "Could not identify the seller's GSTIN"));
        }

        if (identifiers.cin().isEmpty()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "No GSTIN found in document"));
        }

        String cin = identifiers.cin().get();
        Optional<McaCompanyRecord> registryRow = mcaCsvLookupService.findByCin(cin);
        if (registryRow.isEmpty()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "CIN " + cin + " not found in MCA registry"));
        }

        McaCompanyRecord company = registryRow.get();
        double similarity = nameMatcher.computeSimilarity(supplier.getName(), company.companyName());
        log.info("MCA match for supplier [{}] CIN {}: '{}' ({}), name similarity {}",
                supplierId, cin, company.companyName(), company.statusCode(), similarity);
        if (similarity < NAME_DIFFERENCE_ALERT_THRESHOLD) {
            log.info("Profile name '{}' differs from registered name '{}'; CIN match is authoritative",
                    supplier.getName(), company.companyName());
        }

        if (!company.active()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.REJECTED,
                    "MCA registry status: " + company.statusLabel() + " (" + company.statusCode() + ")"));
        }

        if (StringUtils.hasText(company.companyName())) {
            supplier.setName(company.companyName().trim());
        }
        if (!StringUtils.hasText(supplier.getAddress()) && StringUtils.hasText(company.address())) {
            supplier.setAddress(company.address().trim());
        }
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);
        supplier.setVerificationReason("MCA registry match: " + company.statusLabel() + " (" + cin + ")");

        Supplier saved = supplierRepository.save(supplier);
        log.info("Supplier [{}] VERIFIED against MCA registry as '{}'", supplierId, saved.getName());
        return Optional.of(saved);
    }

    @Transactional
    public Optional<Supplier> markFailed(Long supplierId, String reason) {
        if (supplierId == null) {
            return Optional.empty();
        }
        return supplierRepository.findById(supplierId)
                .map(supplier -> settle(supplier, SupplierVerificationStatus.FAILED, reason));
    }

    private Supplier settle(Supplier supplier, SupplierVerificationStatus status, String reason) {
        supplier.setVerificationStatus(status);
        supplier.setVerificationReason(reason);
        Supplier saved = supplierRepository.save(supplier);
        log.warn("Supplier [{}] verification {}: {}", supplier.getId(), status, reason);
        return saved;
    }
}
