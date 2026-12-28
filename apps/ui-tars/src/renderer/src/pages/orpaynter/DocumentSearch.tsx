import { useId, useRef, useState, type FormEvent } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import { Textarea } from '@renderer/components/ui/textarea';
import { useAccount } from '@renderer/orpaynter/account';
import { track } from '@renderer/orpaynter/analytics';
import {
  ApiError,
  callApi,
  messageOf,
  type Doc,
  type Hit,
} from '@renderer/orpaynter/client';
import { day, Field, Notice, Page, SignedIn } from '@renderer/orpaynter/ui';

const MAX_CHARS = 100_000;

async function makeSearchable(id: string, onStep: (count: number) => void) {
  for (;;) {
    const { done, indexed } = await callApi('documents.index', { id });
    onStep(indexed);
    if (done) return;
    if (!indexed)
      throw new Error('This document could not be made searchable.');
  }
}

function Results({ query, hits }: { query: string; hits: Hit[] }) {
  if (!hits.length) {
    return (
      <Notice>
        Nothing to search yet. Add a document below, then search again.
      </Notice>
    );
  }
  return (
    <section aria-label="Results">
      <p className="mb-2 text-sm text-muted-foreground">
        Closest matches for “{query}”, best first
      </p>
      <ol className="border-t">
        {hits.map((hit) => (
          <li key={hit.id} className="border-b py-5">
            <h2 className="font-display text-lg font-semibold text-navy">
              {hit.title}
            </h2>
            <p className="mt-1 line-clamp-4 max-w-[75ch] text-sm leading-relaxed whitespace-pre-line text-foreground/80 select-text">
              {hit.content}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function AddDocument({ onAdded }: { onAdded: () => void }) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; text: string } | null>(
    null,
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setProgress(0);
    try {
      const doc = await callApi('documents.add', { title, content });
      let done = 0;
      await makeSearchable(doc.id, (count) => {
        done += count;
        setProgress(Math.round((done / doc.pending) * 100));
      });
      track('document_added');
      toast.success(`Added ${title.trim()}.`);
      setTitle('');
      setContent('');
    } catch (e) {
      setError({
        code: e instanceof ApiError ? e.code : '',
        text: messageOf(e),
      });
    } finally {
      setProgress(null);
      onAdded();
    }
  };

  const readFile = async (picked?: File) => {
    if (!picked) return;
    const text = await picked.text();
    setContent(text);
    if (!title) setTitle(picked.name.replace(/\.[^.]+$/, ''));
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field
        label="Title"
        maxLength={200}
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Text</Label>
        <Textarea
          id={id}
          required
          rows={6}
          maxLength={MAX_CHARS}
          className="max-h-60"
          placeholder="Paste an inspection report, claim notes or an estimate."
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
      </div>
      {error && (
        <Notice tone="error">
          {error.text}
          {error.code === 'document_limit' && (
            <>
              {' '}
              <Link to="/account" className="underline underline-offset-4">
                See plans
              </Link>
            </>
          )}
        </Notice>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={progress !== null}>
          {progress === null ? 'Add document' : `Adding… ${progress}%`}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => file.current?.click()}
        >
          Fill from a text file
        </Button>
        <input
          ref={file}
          type="file"
          accept=".txt,.md,.csv,text/plain"
          hidden
          onChange={(e) => {
            readFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
    </form>
  );
}

function DocumentList({
  docs,
  onChange,
}: {
  docs: Doc[];
  onChange: () => void;
}) {
  const [busy, setBusy] = useState('');
  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await work();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy('');
      onChange();
    }
  };
  return (
    <ul className="border-t">
      {docs.map((doc) => (
        <li key={doc.id} className="flex items-center gap-3 border-b py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-navy">
              {doc.title}
            </p>
            <p className="text-[13px] text-muted-foreground">
              Added {day(doc.createdAt)}
            </p>
          </div>
          {doc.pending > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={() =>
                run(doc.id, () => makeSearchable(doc.id, () => {}))
              }
            >
              Finish adding
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Delete ${doc.title}`}
            disabled={!!busy}
            onClick={() => {
              if (
                window.confirm(`Delete “${doc.title}”? This cannot be undone.`)
              )
                run(doc.id, () => callApi('documents.delete', { id: doc.id }));
            }}
          >
            {busy === doc.id ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Trash2 />
            )}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Workspace() {
  const { me, refresh } = useAccount();
  // Keyed by person, so nobody sees a previous account's list on a shared computer.
  const docs = useSWR(['documents', me?.email], () =>
    callApi('documents.list'),
  );
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; hits: Hit[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changed = () => {
    docs.mutate();
    refresh();
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setFound({ query, hits: await callApi('search', { query }) });
      track('document_search');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-10">
      <form onSubmit={search} className="flex gap-3" role="search">
        <Input
          aria-label="Search your documents"
          placeholder="hail damage on the north slope"
          className="h-11 text-base md:text-base"
          maxLength={500}
          required
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" className="h-11 px-7" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {found && <Results {...found} />}
      <div className="grid gap-10 md:grid-cols-2">
        <section>
          <h2 className="mb-4 font-display text-2xl font-semibold text-navy">
            Add a document
          </h2>
          <AddDocument onAdded={changed} />
        </section>
        <section>
          <h2 className="font-display text-2xl font-semibold text-navy">
            Your documents
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            {me?.documents.used} of{' '}
            {me?.documents.limit.toLocaleString('en-US')} used
          </p>
          {docs.error && <Notice tone="error">{messageOf(docs.error)}</Notice>}
          {docs.data && <DocumentList docs={docs.data} onChange={changed} />}
        </section>
      </div>
    </div>
  );
}

export default function DocumentSearch() {
  return (
    <Page
      title="Search your documents"
      intro="Describe what you are looking for in plain words. Search goes by meaning, so the exact phrase does not have to match."
    >
      <SignedIn>
        <Workspace />
      </SignedIn>
    </Page>
  );
}
