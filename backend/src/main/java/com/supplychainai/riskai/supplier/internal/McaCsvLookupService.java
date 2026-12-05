package com.supplychainai.riskai.supplier.internal;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Authoritative registry lookup against a local CSV dataset (either MCA registered-companies
 * indexed by CIN, or GST taxpayer registry indexed by GSTIN).
 */
@Service
public class McaCsvLookupService {

    private static final Logger log = LoggerFactory.getLogger(McaCsvLookupService.class);

    private static final String COL_CIN = "CORPORATE_IDENTIFICATION_NUMBER";
    private static final String COL_NAME = "COMPANY_NAME";
    private static final String COL_STATUS = "COMPANY_STATUS";
    private static final String COL_CLASS = "COMPANY_CLASS";
    private static final String COL_STATE = "REGISTERED_STATE";
    private static final String COL_ADDRESS = "REGISTERED_OFFICE_ADDRESS";
    private static final String COL_EMAIL = "EMAIL_ADDR";

    private static final String COL_GSTIN = "GSTIN";
    private static final String COL_LEGAL_NAME = "LEGAL_NAME";
    private static final String COL_TRADE_NAME = "TRADE_NAME";
    private static final String COL_GST_STATUS = "STATUS";
    private static final String COL_GST_STATE = "STATE";
    private static final String COL_TAXPAYER_TYPE = "TAXPAYER_TYPE";

    private static final Map<String, String> STATUS_LABELS = Map.of(
            "ACTV", "Active",
            "ACTIVE", "Active",
            "STOF", "Struck off",
            "UPSO", "Under process of strike-off",
            "AMAL", "Amalgamated",
            "CLLP", "Converted to LLP",
            "CANCELLED", "Cancelled",
            "INACTIVE", "Inactive",
            "SUSPENDED", "Suspended");

    private final String csvPath;

    public McaCsvLookupService(@Value("${app.mca.local-csv-path:}") String csvPath) {
        this.csvPath = csvPath;
    }

    public boolean isDatasetAvailable() {
        if (csvPath == null || csvPath.isBlank()) {
            return false;
        }
        return Files.isReadable(Paths.get(csvPath.trim()));
    }

    public enum RegistryType {
        MCA_CIN,
        GST_GSTIN,
        NONE
    }

    public record McaCompanyRecord(
            String cin,
            String companyName,
            String statusCode,
            String statusLabel,
            String address,
            String email,
            String state,
            String classOfCompany) {

        public boolean active() {
            String code = statusCode == null ? "" : statusCode.trim().toUpperCase(Locale.ROOT);
            return "ACTV".equals(code) || "ACTIVE".equals(code);
        }
    }

    public RegistryType detectRegistryType() {
        if (!isDatasetAvailable()) {
            return RegistryType.NONE;
        }
        Path path = Paths.get(csvPath.trim());
        try (BufferedReader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
            String headerLine = reader.readLine();
            if (headerLine == null) {
                return RegistryType.NONE;
            }
            Map<String, Integer> columns = indexColumns(parseCsvLine(stripBom(headerLine)));
            if (columns.containsKey(COL_CIN)) {
                return RegistryType.MCA_CIN;
            }
            if (columns.containsKey(COL_GSTIN)) {
                return RegistryType.GST_GSTIN;
            }
        } catch (IOException ex) {
            log.error("Failed to inspect registry CSV header at {}: {}", path, ex.getMessage());
        }
        return RegistryType.NONE;
    }

    public Optional<McaCompanyRecord> findByCin(String cin) {
        return findByKey(cin, COL_CIN, false);
    }

    public Optional<McaCompanyRecord> findByGstin(String gstin) {
        return findByKey(gstin, COL_GSTIN, true);
    }

    private Optional<McaCompanyRecord> findByKey(String key, String keyColumn, boolean gstSchema) {
        if (key == null || key.isBlank()) {
            return Optional.empty();
        }
        if (!isDatasetAvailable()) {
            log.warn("Registry dataset (app.mca.local-csv-path) is not configured or readable; skipping lookup");
            return Optional.empty();
        }

        Path path = Paths.get(csvPath.trim());
        String target = key.trim().toUpperCase(Locale.ROOT);
        long startedAt = System.currentTimeMillis();

        try (BufferedReader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
            String headerLine = reader.readLine();
            if (headerLine == null) {
                log.warn("Registry dataset at {} is empty", path);
                return Optional.empty();
            }

            Map<String, Integer> columns = indexColumns(parseCsvLine(stripBom(headerLine)));
            Integer keyColIndex = columns.get(keyColumn);
            if (keyColIndex == null) {
                log.debug("Registry dataset at {} does not contain column {}", path, keyColumn);
                return Optional.empty();
            }

            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                if (keyColIndex == 0
                        && !(line.startsWith(target + ",") || line.startsWith("\"" + target + "\""))) {
                    continue;
                }
                List<String> values = parseCsvLine(line);
                if (values.size() <= keyColIndex) {
                    continue;
                }
                if (!target.equals(clean(values.get(keyColIndex)).toUpperCase(Locale.ROOT))) {
                    continue;
                }
                McaCompanyRecord record = gstSchema
                        ? toGstRecord(values, columns)
                        : toMcaRecord(values, columns);
                log.info("Registry hit for {} {} in {} ms: '{}' ({})",
                        keyColumn, target, System.currentTimeMillis() - startedAt,
                        record.companyName(), record.statusCode());
                return Optional.of(record);
            }
        } catch (IOException ex) {
            log.error("Failed to read registry dataset at {}: {}", path, ex.getMessage());
            return Optional.empty();
        }

        log.info("{} {} not found in registry dataset (scanned in {} ms)",
                keyColumn, target, System.currentTimeMillis() - startedAt);
        return Optional.empty();
    }

    private McaCompanyRecord toMcaRecord(List<String> values, Map<String, Integer> columns) {
        String statusCode = value(values, columns, COL_STATUS).toUpperCase(Locale.ROOT);
        return new McaCompanyRecord(
                value(values, columns, COL_CIN),
                value(values, columns, COL_NAME),
                statusCode,
                STATUS_LABELS.getOrDefault(statusCode, statusCode.isBlank() ? "Unknown" : statusCode),
                value(values, columns, COL_ADDRESS),
                value(values, columns, COL_EMAIL),
                value(values, columns, COL_STATE),
                value(values, columns, COL_CLASS));
    }

    private McaCompanyRecord toGstRecord(List<String> values, Map<String, Integer> columns) {
        String statusCode = value(values, columns, COL_GST_STATUS).toUpperCase(Locale.ROOT);
        String legalName = value(values, columns, COL_LEGAL_NAME);
        String tradeName = value(values, columns, COL_TRADE_NAME);
        String name = !legalName.isBlank() ? legalName : tradeName;
        String state = value(values, columns, COL_GST_STATE);
        return new McaCompanyRecord(
                value(values, columns, COL_GSTIN),
                name,
                statusCode,
                STATUS_LABELS.getOrDefault(statusCode, statusCode.isBlank() ? "Unknown" : statusCode),
                state,
                "",
                state,
                value(values, columns, COL_TAXPAYER_TYPE));
    }

    private Map<String, Integer> indexColumns(List<String> header) {
        Map<String, Integer> columns = new HashMap<>();
        for (int i = 0; i < header.size(); i++) {
            columns.putIfAbsent(clean(header.get(i)).toUpperCase(Locale.ROOT), i);
        }
        return columns;
    }

    private String value(List<String> values, Map<String, Integer> columns, String column) {
        Integer index = columns.get(column);
        if (index == null || index >= values.size()) {
            return "";
        }
        return clean(values.get(index));
    }

    private static String stripBom(String line) {
        return !line.isEmpty() && line.charAt(0) == '\uFEFF' ? line.substring(1) : line;
    }

    private static String clean(String raw) {
        if (raw == null) {
            return "";
        }
        String value = raw.trim();
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            value = value.substring(1, value.length() - 1).trim();
        }
        return value;
    }

    public static List<String> parseCsvLine(String line) {
        List<String> fields = new ArrayList<>();
        StringBuilder sb = new StringBuilder();
        boolean inQuotes = false;

        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '"') {
                inQuotes = !inQuotes;
            } else if (c == ',' && !inQuotes) {
                fields.add(sb.toString());
                sb.setLength(0);
            } else {
                sb.append(c);
            }
        }
        fields.add(sb.toString());
        return fields;
    }
}
