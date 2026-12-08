package com.supplychainai.riskai;

import org.junit.jupiter.api.Test;
import org.springframework.modulith.core.ApplicationModules;

class ModulithArchitectureTest {

    @Test
    void verifyModularStructure() {
        ApplicationModules modules = ApplicationModules.of(RiskaiApplication.class);
        System.out.println("=== Spring Modulith Modules Detected ===");
        modules.forEach(System.out::println);
        modules.verify();
    }
}
