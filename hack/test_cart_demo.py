import json
import unittest

import cart_demo as demo


class CartIsolation(unittest.TestCase):
    def test_fault_targets_only_cart_lab(self):
        fault = json.loads(demo.MANIFEST.read_text())
        self.assertEqual(fault["metadata"]["namespace"], "boutique-cart-demo")
        self.assertEqual(fault["spec"]["selector"], {
            "namespaces": ["boutique-cart-demo"], "labelSelectors": {"app": "cartservice"}
        })
        self.assertEqual(fault["spec"]["duration"], "5m")

    def test_routes(self):
        self.assertEqual(demo.route("cartservice:7070"), "cartservice:7070")
        self.assertEqual(demo.route("currencyservice:7000"), "currencyservice:7000")
        self.assertEqual(demo.route("productcatalogservice:3550"), "productcatalogservice.boutique.svc:3550")

    def test_evidence(self):
        self.assertFalse(demo.failed(500, "could not retrieve currencies"))
        self.assertFalse(demo.failed(200, "could not retrieve cart"))
        self.assertTrue(demo.failed(500, "could not retrieve cart"))


if __name__ == "__main__":
    unittest.main()
