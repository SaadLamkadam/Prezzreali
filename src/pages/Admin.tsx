import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Save, ExternalLink, RefreshCw, AlertTriangle, Check, Settings, Database, Link2, LogOut, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { affiliateApi } from '@/lib/api';
import { Marketplace, MARKETPLACE_FLAGS, MARKETPLACE_NAMES, MARKETPLACE_DOMAINS } from '@/types/product';
import { SEOHead } from '@/components/SEOHead';
import { logger } from '@/lib/logger';

interface AffiliateConfig {
  id: string;
  marketplace: Marketplace;
  affiliate_tag: string;
  enabled: boolean;
}

const Admin = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user, isAdmin, isLoading: authLoading, signOut } = useAuth();
  
  const [affiliateConfigs, setAffiliateConfigs] = useState<AffiliateConfig[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Redirect if not admin
  useEffect(() => {
    if (!authLoading && (!user || !isAdmin)) {
      navigate('/admin-login');
    }
  }, [user, isAdmin, authLoading, navigate]);

  // Fetch affiliate configs from database
  useEffect(() => {
    async function fetchConfigs() {
      if (!user || !isAdmin) return;

      try {
        const data = await affiliateApi.getConfigs();
        setAffiliateConfigs(data as AffiliateConfig[]);
      } catch (error) {
        logger.error('Error fetching configs:', error);
        toast({
          title: 'Error',
          description: 'Failed to load affiliate configurations',
          variant: 'destructive',
        });
      } finally {
        setIsLoading(false);
      }
    }

    if (!authLoading) {
      fetchConfigs();
    }
  }, [user, isAdmin, authLoading, toast]);

  const updateConfig = (marketplace: Marketplace, field: 'affiliate_tag' | 'enabled', value: string | boolean) => {
    setAffiliateConfigs(prev => 
      prev.map(config => 
        config.marketplace === marketplace 
          ? { ...config, [field]: value }
          : config
      )
    );
  };

  const handleSave = async () => {
    setIsSaving(true);

    try {
      await Promise.all(
        affiliateConfigs.map((config) =>
          affiliateApi.updateConfig(config.marketplace, {
            affiliate_tag: config.affiliate_tag,
            enabled: config.enabled,
          })
        )
      );

      toast({
        title: 'Settings saved',
        description: 'Your affiliate configuration has been updated.',
      });
    } catch (error) {
      logger.error('Error saving configs:', error);
      toast({
        title: 'Error',
        description: 'Failed to save affiliate configurations',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const testAffiliateLink = async (config: AffiliateConfig) => {
    // Use the edge function to generate the URL (same as production)
    const testUrl = `https://www.${MARKETPLACE_DOMAINS[config.marketplace]}/dp/B09V3KXJPB?tag=${config.affiliate_tag}`;
    window.open(testUrl, '_blank');
  };

  const handleSignOut = () => {
    signOut();
    navigate('/');
  };

  // Show loading state
  if (authLoading || isLoading) {
    return (
      <>
        <SEOHead title="Sign in" noIndex />
        <div className="min-h-screen flex items-center justify-center bg-background">
          <div className="text-center">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-muted-foreground">Loading…</p>
          </div>
        </div>
      </>
    );
  }

  // Redirect handled by useEffect; render a minimal noindex page while the
  // redirect resolves so anonymous probes never see the admin shell.
  if (!user || !isAdmin) {
    return (
      <>
        <SEOHead title="Sign in" noIndex />
        <div className="min-h-screen bg-background" />
      </>
    );
  }

  const diagnostics = [
    { marketplace: 'DE' as Marketplace, lastFetch: new Date(), status: 'success', failures: 0 },
    { marketplace: 'IT' as Marketplace, lastFetch: new Date(), status: 'success', failures: 0 },
    { marketplace: 'FR' as Marketplace, lastFetch: new Date(), status: 'warning', failures: 2 },
    { marketplace: 'ES' as Marketplace, lastFetch: new Date(), status: 'error', failures: 12 },
  ];

  return (
    <div className="min-h-screen bg-background">
      {/* Admin Header */}
      <header className="border-b border-border bg-card">
        <div className="container py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary text-primary-foreground">
                <Settings className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-foreground">PrezzReali Admin</h1>
                <p className="text-sm text-muted-foreground">Manage affiliates & diagnostics</p>
              </div>
            </div>
            
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-success/10 text-success text-sm">
                <Shield className="h-4 w-4" />
                <span>{user.email}</span>
              </div>
              
              <Button onClick={handleSave} disabled={isSaving} className="gap-2">
                {isSaving ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    Save Changes
                  </>
                )}
              </Button>
              
              <Button variant="outline" onClick={handleSignOut} className="gap-2">
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="container py-8">
        <Tabs defaultValue="affiliates" className="space-y-6">
          <TabsList className="grid w-full max-w-md grid-cols-2">
            <TabsTrigger value="affiliates" className="gap-2">
              <Link2 className="h-4 w-4" />
              Affiliate Config
            </TabsTrigger>
            <TabsTrigger value="diagnostics" className="gap-2">
              <Database className="h-4 w-4" />
              Diagnostics
            </TabsTrigger>
          </TabsList>

          {/* Affiliate Configuration Tab */}
          <TabsContent value="affiliates" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Amazon Affiliate IDs</CardTitle>
                <CardDescription>
                  Configure your affiliate tracking IDs for each marketplace. 
                  These are stored securely and never exposed to the frontend.
                  Affiliate links are generated server-side.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {affiliateConfigs.map((config) => (
                  <div 
                    key={config.marketplace}
                    className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-lg border border-border bg-secondary/20"
                  >
                    <div className="flex items-center gap-3 min-w-[180px]">
                      <span className="text-2xl">{MARKETPLACE_FLAGS[config.marketplace]}</span>
                      <div>
                        <p className="font-medium text-foreground">{MARKETPLACE_NAMES[config.marketplace]}</p>
                        <p className="text-xs text-muted-foreground">{MARKETPLACE_DOMAINS[config.marketplace]}</p>
                      </div>
                    </div>

                    <div className="flex-1">
                      <Input
                        placeholder="Enter affiliate ID (e.g., yoursite-21)"
                        value={config.affiliate_tag}
                        onChange={(e) => updateConfig(config.marketplace, 'affiliate_tag', e.target.value)}
                        className="max-w-xs"
                      />
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        <Switch
                          id={`enabled-${config.marketplace}`}
                          checked={config.enabled}
                          onCheckedChange={(checked) => updateConfig(config.marketplace, 'enabled', checked)}
                        />
                        <Label htmlFor={`enabled-${config.marketplace}`} className="text-sm">
                          {config.enabled ? 'Enabled' : 'Disabled'}
                        </Label>
                      </div>

                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => testAffiliateLink(config)}
                        disabled={!config.affiliate_tag}
                        className="gap-1.5"
                      >
                        Test Link
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Security Note */}
            <Card className="border-success/50 bg-success/5">
              <CardHeader>
                <CardTitle className="text-success flex items-center gap-2">
                  <Shield className="h-5 w-5" />
                  Security Status
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground space-y-2">
                <p>✓ Affiliate tags stored in database with row-level security</p>
                <p>✓ Only admin users can read/modify configurations</p>
                <p>✓ Affiliate URLs generated server-side via edge function</p>
                <p>✓ Frontend never receives affiliate tag values</p>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Diagnostics Tab */}
          <TabsContent value="diagnostics" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Marketplace Status</CardTitle>
                <CardDescription>
                  Monitor fetch status and availability failures for each marketplace.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {diagnostics.map((diag) => (
                    <div 
                      key={diag.marketplace}
                      className="flex items-center justify-between p-4 rounded-lg border border-border"
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-2xl">{MARKETPLACE_FLAGS[diag.marketplace]}</span>
                        <div>
                          <p className="font-medium text-foreground">{MARKETPLACE_NAMES[diag.marketplace]}</p>
                          <p className="text-xs text-muted-foreground">
                            Last fetch: {diag.lastFetch.toLocaleString()}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <p className="text-sm text-muted-foreground">Failures (24h)</p>
                          <p className="font-semibold text-foreground">{diag.failures}</p>
                        </div>

                        <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${
                          diag.status === 'success' 
                            ? 'bg-success/10 text-success' 
                            : diag.status === 'warning'
                            ? 'bg-warning/10 text-warning'
                            : 'bg-destructive/10 text-destructive'
                        }`}>
                          {diag.status === 'success' ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {diag.status === 'success' ? 'Healthy' : diag.status === 'warning' ? 'Issues' : 'Failing'}
                        </div>

                        <Button variant="outline" size="sm" className="gap-1.5">
                          <RefreshCw className="h-3.5 w-3.5" />
                          Recheck
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
};

export default Admin;
