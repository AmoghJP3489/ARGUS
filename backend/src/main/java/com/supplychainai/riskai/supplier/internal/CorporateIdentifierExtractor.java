package com.supplychainai.riskai.supplier.internal;

import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic extraction of India corporate identifiers from document text.
 * No model inference is involved: the identifiers are matched with fixed regexes.
 */
public final class CorporateIdentifierExtractor {

    // CIN: [L/U] + 5 digits + 2 state chars + 4 year digits + 3 industry chars + 6 registration digits
    private static final Pattern CIN_PATTERN =
            Pattern.compile("\\b([LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6})\\b", Pattern.CASE_INSENSITIVE);

    // GSTIN: 2 state digits + 10 PAN chars + 1 entity number + 'Z' + 1 checksum char
    private static final Pattern GSTIN_PATTERN =
            Pattern.compile("\\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\\b", Pattern.CASE_INSENSITIVE);

    private CorporateIdentifierExtractor() {
    }

    public record CorporateIdentifiers(Optional<String> cin, Optional<String> gstin) {
    }

    public static CorporateIdentifiers extract(String rawText) {
        if (rawText == null || rawText.isBlank()) {
            return new CorporateIdentifiers(Optional.empty(), Optional.empty());
        }
        return new CorporateIdentifiers(
                matchFirst(CIN_PATTERN, rawText),
                matchFirst(GSTIN_PATTERN, rawText));
    }

    private static Optional<String> matchFirst(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        if (matcher.find()) {
            return Optional.of(matcher.group(1).toUpperCase());
        }
        return Optional.empty();
    }
}
