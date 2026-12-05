package com.supplychainai.riskai.supplier.internal;

import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.internal.CorporateIdentifierExtractor.CorporateIdentifiers;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService.McaCompanyRecord;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService.RegistryType;

/**
 * Verifies a supplier against the authoritative local registry CSV dataset (either MCA CIN
 * dataset or GSTIN taxpayer dataset) using corporate identifiers extracted from each uploaded
 * document. Every uploaded document is evaluated against the registry so stale verification
 * cannot bypass a new invalid or non-active upload.
 */
@Service
public class SupplierVerificationService {

    private static final Logger log = LoggerFactory.getLogger(SupplierVerificationService.class);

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
    public Optional<Supplier> markVerificationPending(Long supplierId, String fileName) {
        if (supplierId == null) {
            return Optional.empty();
        }
        Supplier supplier = supplierRepository.findById(supplierId).orElse(null);
        if (supplier == null) {
            return Optional.empty();
        }
        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        supplier.setCin(null);
        supplier.setGstin(null);
        supplier.setVerificationReason(
                StringUtils.hasText(fileName)
                        ? "Verifying uploaded document: " + fileName.trim()
                        : "Verifying uploaded document");
        return Optional.of(supplierRepository.save(supplier));
    }

    @Transactional
    public Optional<Supplier> markExtractionFailed(Long supplierId, String reason) {
        if (supplierId == null) {
            return Optional.empty();
        }
        Supplier supplier = supplierRepository.findById(supplierId).orElse(null);
        if (supplier == null) {
            return Optional.empty();
        }
        supplier.setCin(null);
        supplier.setGstin(null);
        String message = StringUtils.hasText(reason)
                ? reason.trim()
                : "Document text/OCR extraction failed";
        return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED, message));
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

        CorporateIdentifiers identifiers = CorporateIdentifierExtractor.extract(extractedText);
        supplier.setCin(identifiers.cin().orElse(null));
        supplier.setGstin(identifiers.gstin().orElse(null));

        if (identifiers.cin().isEmpty() && identifiers.gstin().isEmpty()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "No CIN or GSTIN found in document"));
        }

        if (!mcaCsvLookupService.isDatasetAvailable()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "Registry dataset is not configured or readable on server"));
        }

        RegistryType registryType = mcaCsvLookupService.detectRegistryType();
        if (registryType == RegistryType.GST_GSTIN) {
            return verifyAgainstGstRegistry(supplier, identifiers);
        }
        return verifyAgainstMcaRegistry(supplier, identifiers);
    }

    private Optional<Supplier> verifyAgainstMcaRegistry(Supplier supplier, CorporateIdentifiers identifiers) {
        if (identifiers.cin().isEmpty()) {
            String reason = identifiers.gstin()
                    .map(gstin -> "No CIN found in document (GSTIN " + gstin + " is not verified)")
                    .orElse("No CIN or GSTIN found in document");
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED, reason));
        }

        String cin = identifiers.cin().get();
        Optional<McaCompanyRecord> registryRow = mcaCsvLookupService.findByCin(cin);
        if (registryRow.isEmpty()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "CIN " + cin + " not found in MCA registry"));
        }

        return applyRegistryMatch(supplier, registryRow.get(), "MCA", cin);
    }

    private Optional<Supplier> verifyAgainstGstRegistry(Supplier supplier, CorporateIdentifiers identifiers) {
        if (identifiers.gstin().isEmpty()) {
            String reason = identifiers.cin()
                    .map(cin -> "No GSTIN found in document (CIN " + cin + " cannot be verified against GST registry)")
                    .orElse("No CIN or GSTIN found in document");
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED, reason));
        }

        String gstin = identifiers.gstin().get();
        Optional<McaCompanyRecord> registryRow = mcaCsvLookupService.findByGstin(gstin);
        if (registryRow.isEmpty()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.FAILED,
                    "GSTIN " + gstin + " not found in GST registry"));
        }

        return applyRegistryMatch(supplier, registryRow.get(), "GST", gstin);
    }

    private Optional<Supplier> applyRegistryMatch(
            Supplier supplier,
            McaCompanyRecord company,
            String registryLabel,
            String identifier) {
        double similarity = nameMatcher.computeSimilarity(supplier.getName(), company.companyName());
        log.info("{} match for supplier [{}] {}: '{}' ({}), name similarity {}",
                registryLabel, supplier.getId(), identifier, company.companyName(), company.statusCode(), similarity);
        if (similarity < NAME_DIFFERENCE_ALERT_THRESHOLD) {
            log.info("Profile name '{}' differs from registered name '{}'; {} match is authoritative",
                    supplier.getName(), company.companyName(), registryLabel);
        }

        if (!company.active()) {
            return Optional.of(settle(supplier, SupplierVerificationStatus.REJECTED,
                    registryLabel + " registry status: " + company.statusLabel() + " (" + company.statusCode() + ")"));
        }

        if (StringUtils.hasText(company.companyName())) {
            supplier.setName(company.companyName().trim());
        }
        if (!StringUtils.hasText(supplier.getAddress()) && StringUtils.hasText(company.address())) {
            supplier.setAddress(company.address().trim());
        }
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);
        supplier.setVerificationReason(
                registryLabel + " registry match: " + company.statusLabel() + " (" + identifier + ")");

        Supplier saved = supplierRepository.save(supplier);
        log.info("Supplier [{}] VERIFIED against {} registry as '{}'",
                supplier.getId(), registryLabel, saved.getName());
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
