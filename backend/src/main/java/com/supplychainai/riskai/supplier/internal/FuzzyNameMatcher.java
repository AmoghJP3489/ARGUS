package com.supplychainai.riskai.supplier.internal;

import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

/**
 * Name similarity used for reporting how far the supplier's profile name is from the
 * registry name. Corporate legal suffixes and punctuation are stripped before comparing,
 * so "Acme Industries Pvt. Ltd." and "ACME INDUSTRIES PRIVATE LIMITED" compare equal.
 */
@Component
public final class FuzzyNameMatcher {

    private static final Pattern LEGAL_SUFFIXES = Pattern.compile(
            "\\b(private limited|pvt ltd|pvt limited|private ltd|limited|ltd|llp|incorporated|inc|corp|corporation|co|company)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern PUNCTUATION = Pattern.compile("[^a-zA-Z0-9\\s]");

    public double computeSimilarity(String name1, String name2) {
        String clean1 = normalize(name1);
        String clean2 = normalize(name2);

        if (clean1.equals(clean2)) {
            return clean1.isEmpty() ? 0.0 : 1.0;
        }
        if (clean1.isEmpty() || clean2.isEmpty()) {
            return 0.0;
        }

        int distance = levenshtein(clean1, clean2);
        int maxLen = Math.max(clean1.length(), clean2.length());
        return 1.0 - ((double) distance / maxLen);
    }

    public String normalize(String name) {
        if (name == null) {
            return "";
        }
        String s = name.toLowerCase();
        s = PUNCTUATION.matcher(s).replaceAll(" ");
        s = LEGAL_SUFFIXES.matcher(s).replaceAll(" ");
        return s.trim().replaceAll("\\s+", " ");
    }

    private static int levenshtein(String a, String b) {
        int[] previous = new int[b.length() + 1];
        int[] current = new int[b.length() + 1];

        for (int j = 0; j <= b.length(); j++) {
            previous[j] = j;
        }

        for (int i = 1; i <= a.length(); i++) {
            current[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int substitution = previous[j - 1] + (a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1);
                current[j] = Math.min(substitution, Math.min(previous[j] + 1, current[j - 1] + 1));
            }
            int[] swap = previous;
            previous = current;
            current = swap;
        }

        return previous[b.length()];
    }
}
