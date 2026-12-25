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
 * Verification against the MCA registered-companies dataset supplied as a local CSV.
 * The CSV is authoritative and read directly, so no model or external API can fabricate
 * a matching company record.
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

    private static final Map<String, String> STATUS_LABELS = Map.of(
            "ACTV", "Active",
            "STOF", "Struck off",
            "UPSO", "Under process of strike-off",
            "AMAL", "Amalgamated",
            "CLLP", "Converted to LLP");

    private final String csvPath;

    public McaCsvLookupService(@Value("${app.mca.local-csv-path:}") String csvPath) {
        this.csvPath = csvPath;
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
            return code.contains("ACTV") || code.contains("ACTIVE");
        }
    }

    public Optional<McaCompanyRecord> findByCin(String cin) {
        if (cin == null || cin.isBlank()) {
            return Optional.empty();
        }
        if (csvPath == null || csvPath.isBlank()) {
            log.warn("MCA dataset path (app.mca.local-csv-path) is not configured; skipping registry lookup");
            return Optional.empty();
        }

        Path path = Paths.get(csvPath.trim());
        if (!Files.isReadable(path)) {
            log.warn("MCA dataset not readable at {}; skipping registry lookup", path.toAbsolutePath());
            return Optional.empty();
        }

        String targetCin = cin.trim().toUpperCase(Locale.ROOT);
        long startedAt = System.currentTimeMillis();

        try (BufferedReader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
            String headerLine = reader.readLine();
            if (headerLine == null) {
                log.warn("MCA dataset at {} is empty", path);
                return Optional.empty();
            }

            Map<String, Integer> columns = indexColumns(parseCsvLine(stripBom(headerLine)));
            Integer cinColumn = columns.get(COL_CIN);
            if (cinColumn == null) {
                log.error("MCA dataset at {} is missing the {} column", path, COL_CIN);
                return Optional.empty();
            }

            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                // Cheap pre-filter: CIN is the first column in the official dataset layout.
                if (cinColumn == 0
                        && !(line.startsWith(targetCin + ",") || line.startsWith("\"" + targetCin + "\""))) {
                    continue;
                }
                List<String> values = parseCsvLine(line);
                if (values.size() <= cinColumn) {
                    continue;
                }
                if (!targetCin.equals(clean(values.get(cinColumn)).toUpperCase(Locale.ROOT))) {
                    continue;
                }
                McaCompanyRecord record = toRecord(values, columns);
                log.info("MCA registry hit for CIN {} in {} ms: '{}' ({})",
                        targetCin, System.currentTimeMillis() - startedAt,
                        record.companyName(), record.statusCode());
                return Optional.of(record);
            }
        } catch (IOException ex) {
            log.error("Failed to read MCA dataset at {}: {}", path, ex.getMessage());
            return Optional.empty();
        }

        log.info("CIN {} not found in MCA dataset (scanned in {} ms)",
                targetCin, System.currentTimeMillis() - startedAt);
        return Optional.empty();
    }

    private McaCompanyRecord toRecord(List<String> values, Map<String, Integer> columns) {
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
