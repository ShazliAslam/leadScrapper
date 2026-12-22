import { useEffect, useState } from 'react';
import { User, LogOut, ShieldCheck, Sparkles, Save } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Textarea } from '../components/ui';

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const toast = useToast();
  const { data, refresh } = useApi<any>('/api/automation');
  const [form, setForm] = useState<any>(null);
  const [criteria, setCriteria] = useState<any>({ icp_industries: '', icp_locations: '', must_have_website: true });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.settings) {
      setForm(data.settings);
      setCriteria({
        icp_industries: (data.settings.qualification_criteria?.icp_industries || []).join(', '),
        icp_locations: (data.settings.qualification_criteria?.icp_locations || []).join(', '),
        must_have_website: data.settings.qualification_criteria?.must_have_website ?? true,
      });
    }
  }, [data]);

  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      await apiSend('POST', '/api/integrations', {
        action: 'save-sender',
        sender_name: form.sender_name,
        sender_title: form.sender_title,
        sender_company: form.sender_company,
        sender_email: form.sender_email,
        services: form.services,
        value_proposition: form.value_proposition,
        signature: form.signature,
        physical_address: form.physical_address,
      });
      await apiSend('PUT', '/api/automation', {
        patch: {
          qualification_criteria: {
            ...form.qualification_criteria,
            icp_industries: criteria.icp_industries.split(',').map((v: string) => v.trim()).filter(Boolean),
            icp_locations: criteria.icp_locations.split(',').map((v: string) => v.trim()).filter(Boolean),
            must_have_website: criteria.must_have_website,
          },
        },
      });
      toast.success('Settings saved');
      refresh(true);
    } catch (err: any) {
      toast.error('Save failed', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Sender identity, services, compliance details and qualification criteria. These values shape every generated email."
        actions={
          <Button variant="primary" icon={<Save className="h-3.5 w-3.5" />} loading={busy} onClick={save}>
            Save settings
          </Button>
        }
      />

      {form && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Sender identity &amp; services" description="Used in generated emails and in the compliance footer." icon={<User className="h-4 w-4" />} />
            <div className="grid gap-3 p-4 sm:grid-cols-2">
              <Field label="Sender name" required>
                <Input value={form.sender_name || ''} onChange={(e) => setForm({ ...form, sender_name: e.target.value })} />
              </Field>
              <Field label="Title">
                <Input value={form.sender_title || ''} onChange={(e) => setForm({ ...form, sender_title: e.target.value })} />
              </Field>
              <Field label="Company">
                <Input value={form.sender_company || ''} onChange={(e) => setForm({ ...form, sender_company: e.target.value })} />
              </Field>
              <Field label="Reply-to email" hint="Optional; defaults to the sender account.">
                <Input value={form.sender_email || ''} onChange={(e) => setForm({ ...form, sender_email: e.target.value })} />
              </Field>
            </div>
            <div className="space-y-3 border-t border-line p-4">
              <Field label="Services (one per line)" hint="The qualification engine recommends one of these per lead.">
                <Textarea value={form.services || ''} onChange={(e) => setForm({ ...form, services: e.target.value })} className="min-h-[110px]" />
              </Field>
              <Field label="Value proposition" hint="One or two sentences, no hype. Used verbatim as context for generated emails.">
                <Textarea value={form.value_proposition || ''} onChange={(e) => setForm({ ...form, value_proposition: e.target.value })} />
              </Field>
              <Field label="Signature">
                <Textarea value={form.signature || ''} onChange={(e) => setForm({ ...form, signature: e.target.value })} className="min-h-[70px]" />
              </Field>
              <Field label="Physical address" hint="Recommended for CAN-SPAM compliance; shown in the footer.">
                <Input value={form.physical_address || ''} onChange={(e) => setForm({ ...form, physical_address: e.target.value })} placeholder="Street, City, Country" />
              </Field>
            </div>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader title="Qualification criteria" description="Ideal customer profile used by both scoring engines." icon={<Sparkles className="h-4 w-4" />} />
              <div className="space-y-3 p-4">
                <Field label="ICP industries" hint="Comma separated. Leave empty to score industry fit neutrally.">
                  <Input value={criteria.icp_industries} onChange={(e) => setCriteria({ ...criteria, icp_industries: e.target.value })} placeholder="plumbing, dental, legal" />
                </Field>
                <Field label="ICP locations">
                  <Input value={criteria.icp_locations} onChange={(e) => setCriteria({ ...criteria, icp_locations: e.target.value })} placeholder="Texas, Austin" />
                </Field>
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={criteria.must_have_website}
                    onChange={(e) => setCriteria({ ...criteria, must_have_website: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#7c5cff]"
                  />
                  Require a website (caps the score at 30 without one)
                </label>
                <div className="rounded-lg border border-line bg-[#0c0c10] p-3 text-[11px] leading-relaxed text-muted">
                  <p className="mb-1 font-medium text-ink">Rule-based weights</p>
                  {Object.entries(form.qualification_criteria?.weights || {}).map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <span>{k.replace(/_/g, ' ')}</span>
                      <span className="text-ink tabular">{v as number}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader title="Compliance" icon={<ShieldCheck className="h-4 w-4" />} />
              <div className="space-y-2 p-4 text-xs leading-relaxed text-muted">
                <p>• Sender identification and a one-line opt-out are appended to every email.</p>
                <p>• <code className="font-mono">List-Unsubscribe</code> header is set on every message.</p>
                <p>• No tracking pixels or open tracking by default.</p>
                <p>• Suppressed, unsubscribed and bounced addresses are never contacted again.</p>
                <p>• robots.txt, rate limits and provider terms are respected; challenges are never bypassed.</p>
                <p>• Research visits company websites only for publicly listed business contacts.</p>
              </div>
            </Card>

            <Card>
              <CardHeader title="Account" />
              <div className="space-y-3 p-4">
                <div>
                  <p className="text-[13px] text-ink">{user?.email}</p>
                  <p className="text-xs text-faint">Signed in</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge tone="accent">workspace member</Badge>
                </div>
                <Button variant="secondary" icon={<LogOut className="h-3.5 w-3.5" />} onClick={signOut}>
                  Sign out
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}