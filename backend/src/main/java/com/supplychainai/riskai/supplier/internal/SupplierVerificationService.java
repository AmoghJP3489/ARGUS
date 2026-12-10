package com.supplychainai.riskai.supplier.internal;

import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import com.supplychainai.riskai.document.DocumentFieldExtractor;
import com.supplychainai.riskai.document.ExtractedDocumentFields;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService.McaCompanyRecord;

/**
 * Verifies a supplier against the MCA registered-companies dataset using the CIN extracted by
 * the document/OCR service, and persists OCR-extracted fields (CIN, GSTIN, location, goods, and
 * supplier name fallback) onto the Supplier entity. The registry row remains authoritative for
 * legal identity: on an active match the supplier's name is replaced by the registered name.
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
    private final FuzzyNameMatcher nameMatcher;

    public SupplierVerificationService(
            SupplierRepository supplierRepository,
            McaCsvLookupService mcaCsvLookupService,
            FuzzyNameMatcher nameMatcher) {
        this.supplierRepository = supplierRepository;
        this.mcaCsvLookupService = mcaCsvLookupService;
        this.nameMatcher = nameMatcher;
    }

    @Transactional
    public Optional<Supplier> verifyFromExtractedText(Long supplierId, String extractedText) {
        return verifyFromExtractedText(supplierId, extractedText, DocumentFieldExtractor.extract(extractedText));
    }

    @Transactional
    public Optional<Supplier> verifyFromExtractedText(
            Long supplierId,
            String extractedText,
            ExtractedDocumentFields providedFields) {
        if (supplierId == null) {
            return Optional.empty();
        }

        Supplier supplier = supplierRepository.findById(supplierId).orElse(null);
        if (supplier == null) {
            log.warn("Supplier [{}] not found; skipping verification", supplierId);
            return Optional.empty();
        }

        if (supplier.getVerificationStatus() == SupplierVerificationStatus.VERIFIED) {
            log.info("Supplier [{}] is already VERIFIED; skipping re-verification", supplierId);
            return Optional.of(supplier);
        }

        ExtractedDocumentFields fields = providedFields != null
                ? providedFields
                : DocumentFieldExtractor.extract(extractedText);

        if (StringUtils.hasText(fields.cin())) {
            supplier.setCin(fields.cin());
        }
        if (StringUtils.hasText(fields.gstin())) {
            supplier.setGstin(fields.gstin());
        }
        if (!StringUtils.hasText(supplier.getGoods()) && StringUtils.hasText(fields.goods())) {
            supplier.setGoods(fields.goods());
        }
        if (!StringUtils.hasText(supplier.getAddress()) && StringUtils.hasText(fields.location())) {
            supplier.setAddress(fields.location());
        }

        if (!StringUtils.hasText(fields.cin())) {
            if (!StringUtils.hasText(supplier.getName()) && StringUtils.hasText(fields.supplierName())) {
                supplier.setName(fields.supplierName());
            }
            String reason = StringUtils.hasText(fields.gstin())
                    ? "No CIN found in document (GSTIN " + fields.gstin() + " is not verified)"
                    : "No CIN or GSTIN found in document";
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED, reason));
        }

        String cin = fields.cin();
        Optional<McaCompanyRecord> registryRow = mcaCsvLookupService.findByCin(cin);
        if (registryRow.isEmpty()) {
            if (!StringUtils.hasText(supplier.getName()) && StringUtils.hasText(fields.supplierName())) {
                supplier.setName(fields.supplierName());
            }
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
        } else if (!StringUtils.hasText(supplier.getName()) && StringUtils.hasText(fields.supplierName())) {
            supplier.setName(fields.supplierName());
        }
        if (!StringUtils.hasText(supplier.getAddress()) && StringUtils.hasText(company.address())) {
            supplier.setAddress(company.address().trim());
        }
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);
        supplier.setVerificationReason("MCA registry match: " + company.statusLabel() + " (" + cin + ")");

        Supplier saved = supplierRepository.save(supplier);
        log.info("Supplier [{}] VERIFIED against MCA registry as '{}' (location='{}', goods='{}')",
                supplierId, saved.getName(), saved.getAddress(), saved.getGoods());
        return Optional.of(saved);
    }

    private Supplier settle(Supplier supplier, SupplierVerificationStatus status, String reason) {
        supplier.setVerificationStatus(status);
        supplier.setVerificationReason(reason);
        Supplier saved = supplierRepository.save(supplier);
        log.warn("Supplier [{}] verification {}: {}", supplier.getId(), status, reason);
        return saved;
    }
}
