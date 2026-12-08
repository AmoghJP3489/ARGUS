package com.supplychainai.riskai.supplier.internal;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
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

    // GSTIN: 2 state digits + 10 PAN chars + 1 entity number + 'Z' + 1 checksum char.
    // Allow trailing letters (e.g. OCR-glued "29AAACT2727Q1ZRState"), but reject a following digit.
    private static final Pattern GSTIN_PATTERN =
            Pattern.compile("\\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])(?![0-9])", Pattern.CASE_INSENSITIVE);

    private static final Pattern SELLER_LABEL_PATTERN =
            Pattern.compile("\\b(seller|supplier|from|sold\\s+by)\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern BUYER_LABEL_PATTERN =
            Pattern.compile("\\b(buyer|bill\\s+to|ship\\s+to|consignee|customer|recipient)\\b", Pattern.CASE_INSENSITIVE);

    private record MatchPosition(String value, int index) {
    }

    public record GstinExtraction(Optional<String> sellerGstin, boolean hadBuyerOnlyGstin) {
    }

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
                extractPreferredGstin(rawText));
    }

    /**
     * Extracts the supplier GSTIN, ignoring any GSTIN that appears under a Buyer/Bill To/Ship To/
     * Consignee/Customer/Recipient label unless a Seller/Supplier/From/Sold By label follows it.
     */
    public static Optional<String> extractPreferredGstin(String rawText) {
        return extractSellerGstin(rawText).sellerGstin();
    }

    public static GstinExtraction extractSellerGstin(String rawText) {
        if (rawText == null || rawText.isBlank()) {
            return new GstinExtraction(Optional.empty(), false);
        }

        List<MatchPosition> allGstins = new ArrayList<>();
        Matcher gstinMatcher = GSTIN_PATTERN.matcher(rawText);
        while (gstinMatcher.find()) {
            allGstins.add(new MatchPosition(gstinMatcher.group(1).toUpperCase(Locale.ROOT), gstinMatcher.start()));
        }
        if (allGstins.isEmpty()) {
            return new GstinExtraction(Optional.empty(), false);
        }

        List<Integer> sellerLabels = findPositions(SELLER_LABEL_PATTERN, rawText);
        List<Integer> buyerLabels = findPositions(BUYER_LABEL_PATTERN, rawText);

        List<MatchPosition> sellerCandidates = new ArrayList<>();
        for (MatchPosition gstin : allGstins) {
            int lastSellerBefore = lastPositionBefore(sellerLabels, gstin.index());
            int lastBuyerBefore = lastPositionBefore(buyerLabels, gstin.index());
            if (lastBuyerBefore >= 0 && lastBuyerBefore > lastSellerBefore) {
                continue;
            }
            sellerCandidates.add(gstin);
        }

        if (sellerCandidates.isEmpty()) {
            return new GstinExtraction(Optional.empty(), true);
        }
        if (sellerCandidates.size() == 1 || sellerLabels.isEmpty()) {
            return new GstinExtraction(Optional.of(sellerCandidates.get(0).value()), false);
        }

        String bestGstin = sellerCandidates.get(0).value();
        int bestDistance = Integer.MAX_VALUE;
        for (MatchPosition gstin : sellerCandidates) {
            for (int labelPos : sellerLabels) {
                int distance = Math.abs(gstin.index() - labelPos);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    bestGstin = gstin.value();
                }
            }
        }
        return new GstinExtraction(Optional.of(bestGstin), false);
    }

    private static List<Integer> findPositions(Pattern pattern, String text) {
        List<Integer> positions = new ArrayList<>();
        Matcher matcher = pattern.matcher(text);
        while (matcher.find()) {
            positions.add(matcher.start());
        }
        return positions;
    }

    private static int lastPositionBefore(List<Integer> sortedPositions, int index) {
        int last = -1;
        for (int pos : sortedPositions) {
            if (pos < index) {
                last = pos;
            } else {
                break;
            }
        }
        return last;
    }

    private static Optional<String> matchFirst(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        if (matcher.find()) {
            return Optional.of(matcher.group(1).toUpperCase());
        }
        return Optional.empty();
    }
}
