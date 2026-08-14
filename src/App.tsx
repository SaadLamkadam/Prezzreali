import { lazy, Suspense, type ComponentType } from "react";
import { HelmetProvider } from "react-helmet-async";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import Index from "./pages/Index";
import { useDocumentTitle } from "@/lib/i18n/useDocumentTitle";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

// Code-split heavier routes.
//
// lazyWithReload recovers from the #1 cause of the generic "Something went
// wrong" boundary on this SPA: after a deploy, chunk file hashes change, so a
// user holding a stale index.html requests a chunk that 404s and the dynamic
// import rejects ("Failed to fetch dynamically imported module"). We reload
// once to pull the fresh index + assets. A 10s sessionStorage guard prevents a
// reload loop when the failure is a genuine (non-stale) network/module error.
function lazyWithReload<T extends ComponentType<unknown>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch((error: unknown) => {
      const KEY = "chunk-reload-at";
      const last = Number(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last > 10_000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        window.location.reload();
        return new Promise<{ default: T }>(() => {}); // hold Suspense until reload
      }
      throw error;
    }),
  );
}

const Compare = lazyWithReload(() => import("./pages/Compare"));
const Product = lazyWithReload(() => import("./pages/Product"));
const HowItWorks = lazyWithReload(() => import("./pages/HowItWorks"));
const AmazonDeliveryMalta = lazyWithReload(() => import("./pages/AmazonDeliveryMalta"));
const AmazonCheapestMalta = lazyWithReload(() => import("./pages/AmazonCheapestMalta"));
const AmazonMaltaShopping = lazyWithReload(() => import("./pages/AmazonMaltaShopping"));
const About = lazyWithReload(() => import("./pages/About"));
const Donate = lazyWithReload(() => import("./pages/Donate"));
const Contact = lazyWithReload(() => import("./pages/Contact"));
const DataQuality = lazyWithReload(() => import("./pages/DataQuality"));
const Admin = lazyWithReload(() => import("./pages/Admin"));
const AdminLogin = lazyWithReload(() => import("./pages/AdminLogin"));
const PrivacyPolicy = lazyWithReload(() => import("./pages/PrivacyPolicy"));
const TermsOfUse = lazyWithReload(() => import("./pages/TermsOfUse"));
const AffiliateDisclosure = lazyWithReload(() => import("./pages/AffiliateDisclosure"));
const SeoLanding = lazyWithReload(() => import("./pages/SeoLanding"));
const NotFound = lazyWithReload(() => import("./pages/NotFound"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,        // 1 min: enough to dedupe nav-thrash without serving stale prices
      gcTime: 5 * 60_000,        // 5 min: keep results in cache for back-button restoration
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function AppShell() {
  useDocumentTitle();
  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100] focus:bg-foreground focus:text-background focus:px-3 focus:py-2 focus:rounded-sm focus:text-sm"
      >
        Skip to content
      </a>
      <Suspense fallback={<div className="min-h-screen bg-background" />}>
        <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/compare" element={<Compare />} />
        <Route path="/donate" element={<Donate />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/product/:asin" element={<Product />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/about/data-quality" element={<DataQuality />} />
        <Route path="/amazon-delivery-malta" element={<AmazonDeliveryMalta />} />
        <Route path="/amazon-cheapest-malta" element={<AmazonCheapestMalta />} />
        <Route path="/amazon-malta-shopping" element={<AmazonMaltaShopping />} />
        <Route path="/about" element={<About />} />
        <Route path="/admin-login" element={<AdminLogin />} />
        <Route path="/admin-prezzreali" element={<Admin />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/terms" element={<TermsOfUse />} />
        <Route path="/affiliate-disclosure" element={<AffiliateDisclosure />} />
        <Route path="/cheapest-amazon-for-:slug-in-malta" element={<SeoLanding />} />
        {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
        <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
}

const App = () => (
  <HelmetProvider>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            <AppErrorBoundary>
              <AppShell />
            </AppErrorBoundary>
          </BrowserRouter>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </HelmetProvider>
);

export default App;
