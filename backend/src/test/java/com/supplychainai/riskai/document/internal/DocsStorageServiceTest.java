package com.supplychainai.riskai.document.internal;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.Resource;

class DocsStorageServiceTest {

    @TempDir
    Path tempDir;

    @Test
    @DisplayName("Relative base path with dot segments normalizes cleanly and supports upload + download")
    void relativeBasePathNormalizesAndSupportsRoundTrip() throws Exception {
        Path nestedRoot = tempDir.resolve("nested").resolve("uploads");
        String relativeWithDot = tempDir.toAbsolutePath() + "/nested/./uploads";

        DocumentStorageProperties props = new DocumentStorageProperties(
                relativeWithDot,
                Set.of("application/pdf", "image/png")
        );
        DocsStorageService storageService = new DocsStorageService(props);

        assertTrue(Files.isDirectory(nestedRoot));
        assertTrue(Files.isWritable(nestedRoot));

        byte[] payload = "GSTIN:29AABCK4821M1Z5".getBytes(StandardCharsets.UTF_8);
        String storedRelativePath = storageService.storeDocs(new ByteArrayInputStream(payload), "invoice.pdf");

        assertFalse(Path.of(storedRelativePath).isAbsolute());
        assertTrue(Files.exists(storageService.resolvePath(storedRelativePath)));

        Resource loaded = storageService.loadAsResource(storedRelativePath);
        assertTrue(loaded.exists());
        try (InputStream is = loaded.getInputStream()) {
            assertArrayEquals(payload, is.readAllBytes());
        }
    }

    @Test
    @DisplayName("Path traversal outside root directory is rejected during load and resolve")
    void pathTraversalRejected() throws Exception {
        Path outsideFile = tempDir.resolve("secret.txt");
        Files.writeString(outsideFile, "sensitive-data");

        Path uploadRoot = tempDir.resolve("uploads");
        DocumentStorageProperties props = new DocumentStorageProperties(
                uploadRoot.toString(),
                Set.of("application/pdf")
        );
        DocsStorageService storageService = new DocsStorageService(props);

        assertThrows(FileNotFoundException.class, () -> storageService.loadAsResource("../secret.txt"));
        assertThrows(SecurityException.class, () -> storageService.resolvePath("../secret.txt"));
    }

    @Test
    @DisplayName("Malicious filenames and arbitrary extensions are sanitized while preserving UUID storage layout")
    void maliciousFilenamesAndExtensionsSanitized() throws Exception {
        Path uploadRoot = tempDir.resolve("sanitized-uploads").toAbsolutePath().normalize();
        DocumentStorageProperties props = new DocumentStorageProperties(
                uploadRoot.toString(),
                Set.of("application/pdf", "image/png")
        );
        DocsStorageService storageService = new DocsStorageService(props);

        byte[] payload = "safe-content".getBytes(StandardCharsets.UTF_8);

        String pathFromExecutable = storageService.storeDocs(
                new ByteArrayInputStream(payload), "../../evil.pdf/../../shell.jsp");
        Path resolvedExecutable = storageService.resolvePath(pathFromExecutable);
        assertTrue(resolvedExecutable.startsWith(uploadRoot));
        assertFalse(pathFromExecutable.contains(".."));
        assertFalse(resolvedExecutable.getFileName().toString().endsWith(".jsp"));
        assertFalse(resolvedExecutable.getFileName().toString().contains("/"));

        String pathFromControlChars = storageService.storeDocs(
                new ByteArrayInputStream(payload), "..\\dir\\invoice.pdf\u0000.exe");
        Path resolvedControl = storageService.resolvePath(pathFromControlChars);
        assertTrue(resolvedControl.startsWith(uploadRoot));
        assertFalse(resolvedControl.getFileName().toString().endsWith(".exe"));

        String pathFromValidPdf = storageService.storeDocs(
                new ByteArrayInputStream(payload), "../../nested/gst-certificate.PDF");
        Path resolvedValidPdf = storageService.resolvePath(pathFromValidPdf);
        assertTrue(resolvedValidPdf.startsWith(uploadRoot));
        assertTrue(resolvedValidPdf.getFileName().toString().endsWith(".pdf"));
    }

    @Test
    @DisplayName("deleteDoc removes stored file inside root and rejects traversal or empty paths")
    void deleteDocRemovesStoredFileAndRejectsTraversal() throws Exception {
        Path outsideFile = tempDir.resolve("keep-secret.txt");
        Files.writeString(outsideFile, "do-not-delete");

        Path uploadRoot = tempDir.resolve("delete-uploads");
        DocumentStorageProperties props = new DocumentStorageProperties(
                uploadRoot.toString(),
                Set.of("application/pdf")
        );
        DocsStorageService storageService = new DocsStorageService(props);

        byte[] payload = "removable-pdf".getBytes(StandardCharsets.UTF_8);
        String storedPath = storageService.storeDocs(new ByteArrayInputStream(payload), "removable.pdf");
        Path resolved = storageService.resolvePath(storedPath);
        assertTrue(Files.exists(resolved));

        assertTrue(storageService.deleteDoc(storedPath));
        assertFalse(Files.exists(resolved));
        assertFalse(storageService.deleteDoc(storedPath));

        assertThrows(SecurityException.class, () -> storageService.deleteDoc("../keep-secret.txt"));
        assertTrue(Files.exists(outsideFile));
        assertThrows(IllegalArgumentException.class, () -> storageService.deleteDoc("   "));
    }
}
