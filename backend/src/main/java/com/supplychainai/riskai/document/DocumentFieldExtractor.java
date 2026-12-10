package com.supplychainai.riskai.document;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic parser for structured supplier fields (CIN, GSTIN, supplier name,
 * operating location/address, and goods supplied) from text extracted by PDFBox,
 * Apache Tika, or RapidOCR. No external model call is performed.
 */
public final class DocumentFieldExtractor {

    // CIN: [L/U] + 5 digits + 2 state chars + 4 year digits + 3 industry chars + 6 registration digits
    private static final Pattern CIN_PATTERN =
            Pattern.compile("\\b([LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6})\\b", Pattern.CASE_INSENSITIVE);

    // GSTIN: 2 state digits + 10 PAN chars + 1 entity number + 'Z' + 1 checksum char
    private static final Pattern GSTIN_PATTERN =
            Pattern.compile("\\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern SELLER_HEADER = Pattern.compile(
            "^(seller|supplier|vendor|consignor|exporter|manufacturer|issued\\s*by|billed\\s*by|from)\\b[:\\s-]*$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern BUYER_HEADER = Pattern.compile(
            "^(buyer|customer|consignee|recipient|bill\\s*to|ship\\s*to|billed\\s*to|delivered\\s*to|to)\\b[:\\s-]*$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern METADATA_LINE = Pattern.compile(
            "^(gstin|cin|pan|tan|iec|email|e-mail|phone|tel|mob|mobile|fax|web|website|invoice|date|state\\s*code|declaration|authorised|authorized|for\\s+)\\b.*",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern LABELED_SUPPLIER_NAME = Pattern.compile(
            "^(?:supplier\\s*name|seller\\s*name|company\\s*name|legal\\s*name|trade\\s*name|vendor\\s*name|manufacturer\\s*name|exporter\\s*name|name\\s*of\\s*(?:supplier|company|seller))\\s*[:\\-]\\s*(.+)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LABELED_LOCATION = Pattern.compile(
            "^(?:address|location|registered\\s*(?:office\\s*)?address|registered\\s*office|(?:address\\s*of\\s*)?principal\\s*place\\s*of\\s*business|seller\\s*address|supplier\\s*address|factory\\s*address|plant\\s*location|works)\\s*[:\\-]\\s*(.+)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LABELED_GOODS = Pattern.compile(
            "^(?:goods|goods\\s*supplied|products?|product\\s*description|description\\s*of\\s*goods|nature\\s*of\\s*business(?:\\s*activity)?|principal\\s*business\\s*activity|items?|materials?|commodities?)\\s*[:\\-]\\s*(.+)$",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern ITEMS_TABLE_HEADER = Pattern.compile(
            ".*\\b(description|particulars|item|goods|product)\\b.*\\b(hsn|sac|qty|quantity|rate|amount|price|unit)\\b.*",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TABLE_STOP_LINE = Pattern.compile(
            "^(taxable\\s*value|sub\\s*-?total|subtotal|total|grand\\s*total|cgst|sgst|igst|utgst|cess|tax|declaration|amount\\s*in\\s*words|bank\\s*details|for\\s+.*|authorised\\s+signatory)\\b.*",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TRAILING_TABLE_COLUMNS = Pattern.compile(
            "(?:\\s{2,}.*|\\s*\\|\\s*\\d.*|\\s+\\d{4,8}\\s+[\\d,]+(?:\\.\\d+)?.*|\\s+[\\d,]+(?:\\.\\d+)?\\s*(?:kg|kgs|g|gm|mt|ton|tons|pcs|units?|nos|boxes|l|ltr|ml)\\b.*|\\s+[\\d,]+(?:\\.\\d+)?\\s+[\\d,]+(?:\\.\\d+)?(?:\\s+[\\d,]+(?:\\.\\d+)?)?\\s*)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LEADING_ITEM_INDEX = Pattern.compile("^\\d+[.)]\\s+");

    private static final Pattern ADDRESS_HINT = Pattern.compile(
            "(?:\\b[1-9]\\d{5}\\b|,|road|rd|street|st|lane|avenue|ave|estate|plot|sector|phase|area|nagar|park|industrial|city|dist|district|state|india|china|karnataka|maharashtra|gujarat|tamil\\s*nadu|delhi|telangana|kerala)",
            Pattern.CASE_INSENSITIVE);

    private static final Set<String> PLACEHOLDER_VALUES = Set.of(
            "null", "none", "n/a", "na", "unknown", "not specified", "not available", "-");

    private DocumentFieldExtractor() {
    }

    public static ExtractedDocumentFields extract(String rawText) {
        if (rawText == null || rawText.isBlank()) {
            return ExtractedDocumentFields.empty();
        }

        String cin = matchFirst(CIN_PATTERN, rawText);
        String gstin = matchFirst(GSTIN_PATTERN, rawText);

        String[] lines = rawText.split("\\R");
        String supplierName = null;
        List<String> addressParts = new ArrayList<>();
        Set<String> goodsItems = new LinkedHashSet<>();

        boolean inSellerSection = false;
        boolean inBuyerSection = false;
        boolean inItemsTable = false;

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                if (inSellerSection && supplierName != null && !addressParts.isEmpty()) {
                    inSellerSection = false;
                }
                continue;
            }

            if (SELLER_HEADER.matcher(line).matches()) {
                inSellerSection = true;
                inBuyerSection = false;
                inItemsTable = false;
                continue;
            }
            if (BUYER_HEADER.matcher(line).matches()) {
                inSellerSection = false;
                inBuyerSection = true;
                inItemsTable = false;
                continue;
            }
            if (ITEMS_TABLE_HEADER.matcher(line).matches()) {
                inSellerSection = false;
                inBuyerSection = false;
                inItemsTable = true;
                continue;
            }

            if (inItemsTable) {
                if (TABLE_STOP_LINE.matcher(line).matches()) {
                    inItemsTable = false;
                    continue;
                }
                String item = extractItemDescription(line);
                if (item != null) {
                    goodsItems.add(item);
                }
                continue;
            }

            if (inBuyerSection) {
                continue;
            }

            Matcher nameMatcher = LABELED_SUPPLIER_NAME.matcher(line);
            if (nameMatcher.matches() && supplierName == null) {
                supplierName = clean(nameMatcher.group(1));
                continue;
            }
            Matcher locMatcher = LABELED_LOCATION.matcher(line);
            if (locMatcher.matches()) {
                String loc = clean(locMatcher.group(1));
                if (loc != null) {
                    addressParts.add(loc);
                }
                continue;
            }
            Matcher goodsMatcher = LABELED_GOODS.matcher(line);
            if (goodsMatcher.matches()) {
                String g = clean(goodsMatcher.group(1));
                if (g != null) {
                    goodsItems.add(g);
                }
                continue;
            }

            if (inSellerSection) {
                if (METADATA_LINE.matcher(line).matches()) {
                    continue;
                }
                if (supplierName == null) {
                    supplierName = clean(line);
                } else if (ADDRESS_HINT.matcher(line).find() || addressParts.isEmpty()) {
                    String part = clean(line);
                    if (part != null) {
                        addressParts.add(part);
                    }
                }
            }
        }

        String location = addressParts.isEmpty() ? null : String.join(", ", addressParts);
        String goods = goodsItems.isEmpty() ? null : String.join(", ", goodsItems);
        return new ExtractedDocumentFields(cin, gstin, supplierName, location, goods);
    }

    private static String matchFirst(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        if (matcher.find()) {
            return matcher.group(1).toUpperCase(Locale.ROOT);
        }
        return null;
    }

    private static String extractItemDescription(String line) {
        String stripped = TRAILING_TABLE_COLUMNS.matcher(line).replaceFirst("").trim();
        stripped = LEADING_ITEM_INDEX.matcher(stripped).replaceFirst("").trim();
        if (stripped.isEmpty()) {
            return null;
        }
        if (!stripped.chars().anyMatch(Character::isLetter)) {
            return null;
        }
        return clean(stripped);
    }

    private static String clean(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim().replaceAll("\\s+", " ");
        if (trimmed.isEmpty() || PLACEHOLDER_VALUES.contains(trimmed.toLowerCase(Locale.ROOT))) {
            return null;
        }
        return trimmed;
    }
}
