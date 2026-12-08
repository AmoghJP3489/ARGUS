package com.supplychainai.riskai.supplier.internal;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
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
 * Loads the GST registry CSV once into an in-memory map keyed by upper-cased GSTIN.
 */
@Service
public class GstRegistryLookupService {

    private static final Logger log = LoggerFactory.getLogger(GstRegistryLookupService.class);

    private final Map<String, GstRecord> recordsByGstin;

    public GstRegistryLookupService(@Value("${app.gst.local-csv-path:}") String csvPath) {
        this.recordsByGstin = loadRegistry(csvPath);
    }

    public record GstRecord(
            String gstin,
            String legalName,
            String tradeName,
            String status,
            String state,
            String registrationDate,
            String taxpayerType,
            String source,
            String datasetVersion,
            String lastUpdated) {

        public boolean isActive() {
            return "ACTIVE".equalsIgnoreCase(status == null ? "" : status.trim());
        }
    }

    public Optional<GstRecord> findByGstin(String gstin) {
        if (gstin == null || gstin.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(recordsByGstin.get(gstin.trim().toUpperCase(Locale.ROOT)));
    }

    private Map<String, GstRecord> loadRegistry(String csvPath) {
        if (csvPath == null || csvPath.isBlank()) {
            log.warn("GST registry path (app.gst.local-csv-path) is not configured; GST lookup will return empty");
            return Collections.emptyMap();
        }

        Path path = Paths.get(csvPath.trim());
        if (!Files.isReadable(path)) {
            log.warn("GST registry CSV is not readable at {}; GST lookup will return empty", path.toAbsolutePath());
            return Collections.emptyMap();
        }

        Map<String, GstRecord> map = new HashMap<>();
        try (BufferedReader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
            String headerLine = reader.readLine();
            if (headerLine == null) {
                log.warn("GST registry CSV at {} is empty", path);
                return Collections.emptyMap();
            }

            Map<String, Integer> columns = indexColumns(parseCsvLine(stripBom(headerLine)));
            Integer gstinCol = columns.get("gstin");
            if (gstinCol == null) {
                log.warn("GST registry CSV at {} is missing the 'gstin' column", path);
                return Collections.emptyMap();
            }

            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                List<String> values = parseCsvLine(line);
                if (values.size() <= gstinCol) {
                    continue;
                }
                String gstin = clean(values.get(gstinCol)).toUpperCase(Locale.ROOT);
                if (gstin.isEmpty()) {
                    continue;
                }
                GstRecord record = new GstRecord(
                        gstin,
                        value(values, columns, "legal_name"),
                        value(values, columns, "trade_name"),
                        value(values, columns, "status").toUpperCase(Locale.ROOT),
                        value(values, columns, "state"),
                        value(values, columns, "registration_date"),
                        value(values, columns, "taxpayer_type"),
                        value(values, columns, "source"),
                        value(values, columns, "dataset_version"),
                        value(values, columns, "last_updated"));
                map.put(gstin, record);
            }
            log.info("Loaded {} GST registry records from {}", map.size(), path.toAbsolutePath());
        } catch (IOException ex) {
            log.warn("Failed to read GST registry CSV at {}: {}", path.toAbsolutePath(), ex.getMessage());
            return Collections.emptyMap();
        }

        return Collections.unmodifiableMap(map);
    }

    private static Map<String, Integer> indexColumns(List<String> header) {
        Map<String, Integer> columns = new HashMap<>();
        for (int i = 0; i < header.size(); i++) {
            columns.putIfAbsent(clean(header.get(i)).toLowerCase(Locale.ROOT), i);
        }
        return columns;
    }

    private static String value(List<String> values, Map<String, Integer> columns, String column) {
        Integer idx = columns.get(column);
        if (idx == null || idx >= values.size()) {
            return "";
        }
        return clean(values.get(idx));
    }

    private static String stripBom(String line) {
        return !line.isEmpty() && line.charAt(0) == '\uFEFF' ? line.substring(1) : line;
    }

    private static String clean(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.trim();
    }

    public static List<String> parseCsvLine(String line) {
        List<String> fields = new ArrayList<>();
        StringBuilder sb = new StringBuilder();
        boolean inQuotes = false;

        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '"') {
                if (inQuotes && i + 1 < line.length() && line.charAt(i + 1) == '"') {
                    sb.append('"');
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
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
