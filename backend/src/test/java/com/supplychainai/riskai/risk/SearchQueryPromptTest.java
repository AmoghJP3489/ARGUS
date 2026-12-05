package com.supplychainai.riskai.risk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.prompt.PromptTemplate;
import org.springframework.core.io.ClassPathResource;

import com.supplychainai.riskai.supplier.Supplier;

class SearchQueryPromptTest {

    @Test
    void searchQueryPromptRendersSupplierDetailsAndValidJsonExample() {
        Supplier supplier = new Supplier();
        supplier.setId(42L);
        supplier.setName("Bharat Precision Forgings Pvt Ltd");
        supplier.setAddress("Pune, Maharashtra, India");
        supplier.setGoods("automotive crankshafts, transmission gears, CNC shafts");

        PromptTemplate template = new PromptTemplate(new ClassPathResource("prompts/searchquerydemo.st"));
        String rendered = template.render(Map.of(
                "supplierName", supplier.getName(),
                "supplierLocation", supplier.getAddress(),
                "goods", supplier.getGoods(),
                "destination", "Chennai, India",
                "transport", "road, rail"
        ));

        assertTrue(rendered.contains("Supplier: Bharat Precision Forgings Pvt Ltd"));
        assertTrue(rendered.contains("Location: Pune, Maharashtra, India"));
        assertTrue(rendered.contains("Goods: automotive crankshafts, transmission gears, CNC shafts"));
        assertTrue(rendered.contains("Destination: Chennai, India"));
        assertTrue(rendered.contains("Transport: road, rail"));
        assertTrue(rendered.contains("1. Direct manufacturing disruptions in Pune, Maharashtra, India"));
        assertTrue(rendered.contains("\"queries\": ["));
        assertFalse(rendered.contains("Shenzhen"));
        assertFalse(rendered.contains("\\{"));
        assertEquals("automotive crankshafts, transmission gears, CNC shafts", supplier.getGoods());
    }
}
