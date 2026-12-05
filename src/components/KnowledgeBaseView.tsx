import { useState, useEffect } from 'react';
import {
  Plus,
  ArrowLeft,
  Search,
  RefreshCw,
  FileText,
  Trash2,
  X,
  Upload,
  Loader2,
  Download,
} from 'lucide-react';
import type { KbChunk, KbDocument, KnowledgeBase } from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { UI_STRINGS } from '../lib/i18n.ts';
import { apiRequest, downloadProtectedFile } from '../lib/api.ts';
import {
  uploadKbDocumentPresigned,
  type PresignedUploadProgress,
} from '../lib/presignedUpload.ts';

interface KnowledgeBaseViewProps {
  knowledgeBases: KnowledgeBase[];
  language: UiLanguage;
  onChanged: () => Promise<void>;
}

export function KnowledgeBaseView({
  knowledgeBases,
  language,
  onChanged,
}: KnowledgeBaseViewProps) {
  const t = UI_STRINGS[language];
  const [selectedKb, setSelectedKb] = useState<KnowledgeBase | null>(null);
  const [documents, setDocuments] = useState<KbDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);

  // Create/Edit KB Modal (Screenshot 14)
  const [kbModalOpen, setKbModalOpen] = useState(false);
  const [editingKb, setEditingKb] = useState<KnowledgeBase | null>(null);
  const [kbName, setKbName] = useState('');
  const [kbDesc, setKbDesc] = useState('');
  const [kbEnabled, setKbEnabled] = useState(true);
  const [savingKb, setSavingKb] = useState(false);

  // Upload Document Modal (Screenshot 12)
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docName, setDocName] = useState('');
  const [chunkSize, setChunkSize] = useState(800);
  const [chunkOverlap, setChunkOverlap] = useState(120);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<PresignedUploadProgress | null>(null);

  // View Chunks Modal
  const [chunksModalDoc, setChunksModalDoc] = useState<KbDocument | null>(null);
  const [chunks, setChunks] = useState<KbChunk[]>([]);

  // Recall Test Modal
  const [recallModalOpen, setRecallModalOpen] = useState(false);
  const [recallQuery, setRecallQuery] = useState('');
  const [recallMatches, setRecallMatches] = useState<Array<{ id: string; content: string; score: number }>>([]);
  const [recalling, setRecalling] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

  const progressWidthClass = (pct: number) => {
    if (pct >= 98) return 'w-full';
    if (pct >= 90) return 'w-11/12';
    if (pct >= 80) return 'w-10/12';
    if (pct >= 70) return 'w-9/12';
    if (pct >= 60) return 'w-7/12';
    if (pct >= 50) return 'w-6/12';
    if (pct >= 40) return 'w-5/12';
    if (pct >= 30) return 'w-4/12';
    if (pct >= 20) return 'w-3/12';
    if (pct >= 10) return 'w-2/12';
    return 'w-1/12';
  };

  const loadDocuments = async (kbId: string) => {
    setLoadingDocs(true);
    try {
      const res = await apiRequest<{ documents: KbDocument[] }>(`/api/kb/${kbId}/documents`);
      setDocuments(res.documents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    if (selectedKb) {
      void loadDocuments(selectedKb.id);
    }
  }, [selectedKb?.id]);

  const openCreateKb = () => {
    setEditingKb(null);
    setKbName('');
    setKbDesc('');
    setKbEnabled(true);
    setKbModalOpen(true);
  };

  const openEditKb = (kb: KnowledgeBase) => {
    setEditingKb(kb);
    setKbName(kb.name);
    setKbDesc(kb.description);
    setKbEnabled(kb.enabled);
    setKbModalOpen(true);
  };

  const handleSaveKb = async () => {
    if (!kbName.trim()) return;
    setSavingKb(true);
    setError(null);
    try {
      if (editingKb) {
        await apiRequest(`/api/kb/${editingKb.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: kbName.trim(),
            description: kbDesc.slice(0, 300),
            enabled: kbEnabled,
          }),
        });
      } else {
        await apiRequest('/api/kb', {
          method: 'POST',
          body: JSON.stringify({
            name: kbName.trim(),
            description: kbDesc.slice(0, 300),
            enabled: kbEnabled,
          }),
        });
      }
      await onChanged();
      setKbModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save knowledge base.');
    } finally {
      setSavingKb(false);
    }
  };

  const handleDeleteKb = async (id: string) => {
    try {
      await apiRequest(`/api/kb/${id}`, { method: 'DELETE' });
      if (selectedKb?.id === id) setSelectedKb(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete knowledge base.');
    }
  };

  const handleUploadSubmit = async () => {
    if (!selectedKb || !selectedFile) return;
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        `File too large (${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is 200 MB.`
      );
      return;
    }
    setUploading(true);
    setError(null);
    setUploadError(null);
    setUploadProgress({
      stage: 'presigning',
      currentChunk: 0,
      totalChunks: 1,
      percent: 4,
      transport: 'direct-rustfs',
    });
    try {
      await uploadKbDocumentPresigned({
        kbId: selectedKb.id,
        file: selectedFile,
        docName: docName.trim() || selectedFile.name,
        chunkSize,
        chunkOverlap,
        onProgress: (prog) => setUploadProgress(prog),
      });
      await loadDocuments(selectedKb.id);
      await onChanged();
      setUploadModalOpen(false);
      setSelectedFile(null);
      setDocName('');
      setUploadProgress(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleViewChunks = async (doc: KbDocument) => {
    if (!selectedKb) return;
    setChunksModalDoc(doc);
    try {
      const res = await apiRequest<{ chunks: KbChunk[] }>(
        `/api/kb/${selectedKb.id}/documents/${doc.id}/chunks`
      );
      setChunks(res.chunks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chunks.');
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!selectedKb) return;
    try {
      await apiRequest(`/api/kb/${selectedKb.id}/documents/${docId}`, { method: 'DELETE' });
      await loadDocuments(selectedKb.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  };

  const handleRunRecall = async () => {
    if (!selectedKb || !recallQuery.trim()) return;
    setRecalling(true);
    setError(null);
    try {
      const res = await apiRequest<{ matches: Array<{ id: string; content: string; score: number }> }>(
        `/api/kb/${selectedKb.id}/recall`,
        {
          method: 'POST',
          body: JSON.stringify({ query: recallQuery.trim() }),
        }
      );
      setRecallMatches(res.matches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recall test failed.');
    } finally {
      setRecalling(false);
    }
  };

  // DETAIL VIEW (Screenshot 13)
  if (selectedKb) {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setSelectedKb(null)}
              className="mt-1 p-1.5 rounded-lg text-[#4B5563] hover:bg-white dark:hover:bg-[#1F2937]"
              aria-label="Back to Knowledge Base list"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="font-display text-[20px] font-semibold text-[#111827] dark:text-white">
                {selectedKb.name}
              </h1>
              <p className="text-[12.5px] text-[#6B7280] dark:text-[#94A3B8]">
                Manage documents, parsing status, and content chunks.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setRecallMatches([]);
                setRecallQuery('');
                setRecallModalOpen(true);
              }}
              className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px] font-medium text-[#111827] dark:text-white inline-flex items-center gap-1.5"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Recall test</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                setDocName('');
                setUploadError(null);
                setUploadModalOpen(true);
              }}
              className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Upload document</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3.5 py-2 text-[12.5px] text-[#DC2626]">
            {error}
          </div>
        )}

        <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="px-5 py-3 border-b border-[#E5E7EB] dark:border-[#1F2937] flex justify-end">
            <button
              type="button"
              onClick={() => loadDocuments(selectedKb.id)}
              className="text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] inline-flex items-center gap-1.5 hover:text-[#1677FF]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDocs ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] dark:border-[#1F2937] text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                  <th className="py-3 px-5">Document name</th>
                  <th className="py-3 px-4">File size</th>
                  <th className="py-3 px-4">Parsing status</th>
                  <th className="py-3 px-4">Created at</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {documents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-[13px] text-[#6B7280]">
                      No documents uploaded yet. Upload a PDF, TXT, Markdown, CSV, or JSON file.
                    </td>
                  </tr>
                ) : (
                  documents.map((doc) => (
                    <tr
                      key={doc.id}
                      className="border-t border-[#F1F5F9] dark:border-[#1F2937] text-[13px]"
                    >
                      <td className="py-3.5 px-5 font-semibold text-[#111827] dark:text-white">
                        {doc.name}
                      </td>
                      <td className="py-3.5 px-4 text-[#4B5563] dark:text-[#CBD5E1] tabular-nums">
                        {doc.fileSize > 1024 * 1024
                          ? `${(doc.fileSize / (1024 * 1024)).toFixed(2)} MB`
                          : `${Math.max(1, Math.round(doc.fileSize / 1024))} KB`}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="px-2.5 py-0.5 rounded bg-[#DCFCE7] dark:bg-[#064E3B]/50 text-[#15803D] dark:text-[#6EE7B7] text-[11.5px] font-medium">
                          {doc.parsingStatus}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-[#6B7280] tabular-nums">
                        {new Date(doc.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3.5 px-5">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setError(null);
                              void downloadProtectedFile(
                                `/api/kb/${selectedKb.id}/documents/${doc.id}/download`,
                                doc.name
                              ).catch((err) => {
                                setError(
                                  err instanceof Error ? err.message : 'Failed to download document.'
                                );
                              });
                            }}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleViewChunks(doc)}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B]"
                          >
                            View chunks
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDoc(doc.id)}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Upload Document Modal (Screenshot 12) */}
        {uploadModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[500px] shadow-xl p-6 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
                    Upload document
                  </h2>
                  <p className="text-[12.5px] text-[#6B7280] mt-0.5">
                    Choose a file and confirm its name. It will be parsed after submission.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUploadError(null);
                    setUploadModalOpen(false);
                  }}
                  className="text-[#6B7280] hover:text-[#111827]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {uploadError && (
                <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3 py-2 text-[12.5px] text-[#DC2626]">
                  {uploadError}
                </div>
              )}

              {!selectedFile ? (
                <label className="border-2 border-dashed border-[#D1D5DB] dark:border-[#334155] rounded-xl p-8 flex flex-col items-center justify-center cursor-pointer hover:border-[#1677FF] transition-colors">
                  <Upload className="w-7 h-7 text-[#6B7280] mb-2" />
                  <span className="text-[13px] font-medium text-[#111827] dark:text-white">
                    Click to choose PDF, TXT, MD, CSV, or JSON
                  </span>
                  <span className="text-[11.5px] text-[#6B7280] mt-1">
                    Max 200 MB · Presigned chunked upload to RustFS (5 MB parts)
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.txt,.md,.csv,.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        if (f.size > MAX_UPLOAD_BYTES) {
                          setUploadError(
                            `File "${f.name}" is ${(f.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 200 MB limit.`
                          );
                          setSelectedFile(null);
                          setDocName('');
                          return;
                        }
                        setUploadError(null);
                        setSelectedFile(f);
                        setDocName(f.name);
                      }
                    }}
                  />
                </label>
              ) : (
                <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="w-5 h-5 text-[#6B7280] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[#111827] dark:text-white truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280] tabular-nums">
                        {selectedFile.size > 1024 * 1024
                          ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB`
                          : `${Math.max(1, Math.round(selectedFile.size / 1024))} KB`}
                        {' · '}
                        {selectedFile.size > 5 * 1024 * 1024
                          ? `${Math.ceil(selectedFile.size / (5 * 1024 * 1024))} presigned chunks`
                          : 'Single presigned PUT'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      setSelectedFile(null);
                      setDocName('');
                    }}
                    className="text-[#6B7280] hover:text-[#DC2626] disabled:opacity-40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div>
                <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                  Document name
                </label>
                <input
                  type="text"
                  value={docName}
                  disabled={uploading}
                  onChange={(e) => setDocName(e.target.value)}
                  placeholder="schematic.pdf"
                  className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Text Chunk Size (chars)
                  </label>
                  <input
                    type="number"
                    min={200}
                    max={3000}
                    step={50}
                    disabled={uploading}
                    value={chunkSize}
                    onChange={(e) => setChunkSize(Number(e.target.value) || 800)}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Chunk Overlap (chars)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    step={20}
                    disabled={uploading}
                    value={chunkOverlap}
                    onChange={(e) => setChunkOverlap(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] tabular-nums"
                  />
                </div>
              </div>

              {uploading && uploadProgress && (
                <div className="rounded-xl border border-[#BFDBFE] dark:border-[#1E3A8A] bg-[#EFF6FF] dark:bg-[#1E3A8A]/20 p-3 space-y-2">
                  <div className="flex items-center justify-between text-[12px] font-medium text-[#1D4ED8] dark:text-[#93C5FD]">
                    <span>
                      {uploadProgress.stage === 'presigning'
                        ? 'Requesting RustFS presigned URL...'
                        : uploadProgress.stage === 'uploading'
                          ? `Uploading chunk ${uploadProgress.currentChunk}/${uploadProgress.totalChunks} to RustFS...`
                          : 'Parsing & indexing document chunks...'}
                    </span>
                    <span className="font-mono tabular-nums">{uploadProgress.percent}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#DBEAFE] dark:bg-[#0F172A] overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-[#1677FF] transition-all duration-150 ${progressWidthClass(
                        uploadProgress.percent
                      )}`}
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    setUploadError(null);
                    setUploadModalOpen(false);
                  }}
                  className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedFile || uploading}
                  onClick={handleUploadSubmit}
                  className="h-9 px-4 rounded-lg bg-[#1677FF] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {uploading
                      ? uploadProgress?.stage === 'indexing'
                        ? 'Chunking...'
                        : 'Uploading...'
                      : 'Upload & Chunk'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* View Chunks Modal */}
        {chunksModalDoc && (
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[680px] max-h-[82vh] flex flex-col shadow-xl">
              <div className="px-6 py-4 border-b border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-between">
                <h3 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white">
                  {chunksModalDoc.name} · Content Chunks ({chunks.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setChunksModalDoc(null)}
                  className="text-[#6B7280] hover:text-[#111827]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-3">
                {chunks.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-[#E5E7EB] dark:border-[#334155] p-3.5 bg-[#F8FAFC] dark:bg-[#0F172A]"
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#6B7280] mb-1.5">
                      <span>Chunk #{c.chunkIndex + 1}</span>
                      <span>~{c.tokenCount} tokens</span>
                    </div>
                    <p className="text-[12.5px] text-[#1F2937] dark:text-[#E2E8F0] whitespace-pre-wrap leading-relaxed">
                      {c.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Recall Test Modal */}
        {recallModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[640px] max-h-[82vh] flex flex-col shadow-xl">
              <div className="px-6 py-4 border-b border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-between">
                <h3 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white">
                  Knowledge Base Recall Test
                </h3>
                <button
                  type="button"
                  onClick={() => setRecallModalOpen(false)}
                  className="text-[#6B7280]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={recallQuery}
                    onChange={(e) => setRecallQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleRunRecall()}
                    placeholder="Enter a test query to retrieve matching chunks..."
                    className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                  />
                  <button
                    type="button"
                    disabled={recalling}
                    onClick={handleRunRecall}
                    className="h-9 px-4 rounded-lg bg-[#1677FF] text-white text-[13px] font-medium"
                  >
                    {recalling ? 'Searching...' : 'Test Recall'}
                  </button>
                </div>

                {recallMatches.length === 0 ? (
                  <p className="text-[12.5px] text-[#6B7280] text-center py-6">
                    Run a query to inspect semantic &amp; keyword recall scores.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {recallMatches.map((m, idx) => (
                      <div
                        key={m.id}
                        className="rounded-xl border border-[#E5E7EB] dark:border-[#334155] p-3.5"
                      >
                        <div className="flex justify-between text-[11.5px] font-mono text-[#1677FF] mb-1">
                          <span>Match #{idx + 1}</span>
                          <span>Score: {m.score.toFixed(3)}</span>
                        </div>
                        <p className="text-[12.5px] text-[#1F2937] dark:text-[#E2E8F0] whitespace-pre-wrap">
                          {m.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // LIST VIEW (Screenshot 11)
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-display text-[22px] font-semibold text-[#111827] dark:text-white">
          {t.knowledgeBase}
        </h1>
        <button
          type="button"
          onClick={openCreateKb}
          className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t.newKnowledgeBase}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3.5 py-2 text-[12.5px] text-[#DC2626]">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl overflow-x-auto shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <table className="w-full text-left border-collapse min-w-[740px]">
          <thead>
            <tr className="border-b border-[#E5E7EB] dark:border-[#1F2937] text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
              <th className="py-3 px-5">Knowledge base name</th>
              <th className="py-3 px-4">Description</th>
              <th className="py-3 px-4">Documents</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Created at</th>
              <th className="py-3 px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {knowledgeBases.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-[13px] text-[#6B7280]">
                  No knowledge bases yet. Click &quot;+ New knowledge base&quot; to create one.
                </td>
              </tr>
            ) : (
              knowledgeBases.map((kb) => (
                <tr
                  key={kb.id}
                  className="border-t border-[#F1F5F9] dark:border-[#1F2937] text-[13px]"
                >
                  <td className="py-3.5 px-5 font-semibold text-[#111827] dark:text-white whitespace-nowrap">
                    {kb.name}
                  </td>
                  <td className="py-3.5 px-4 text-[#6B7280] dark:text-[#94A3B8] max-w-[340px] truncate">
                    {kb.description || '—'}
                  </td>
                  <td className="py-3.5 px-4 tabular-nums text-[#374151] dark:text-[#CBD5E1]">
                    {kb.documentCount}
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`px-2.5 py-0.5 rounded text-[11.5px] font-medium ${
                        kb.enabled
                          ? 'bg-[#DCFCE7] dark:bg-[#064E3B]/50 text-[#15803D] dark:text-[#6EE7B7]'
                          : 'bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {kb.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-[#6B7280] tabular-nums whitespace-nowrap">
                    {new Date(kb.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3.5 px-5">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedKb(kb)}
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B]"
                      >
                        Manage
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditKb(kb)}
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteKb(kb.id)}
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Knowledge Base Modal (Screenshot 14) */}
      {kbModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[480px] shadow-xl p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
                  {editingKb ? 'Edit knowledge base' : 'New knowledge base'}
                </h2>
                <p className="text-[12.5px] text-[#6B7280] mt-0.5">
                  The name and description help distinguish knowledge bases.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKbModalOpen(false)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                Knowledge base name
              </label>
              <input
                type="text"
                value={kbName}
                onChange={(e) => setKbName(e.target.value)}
                placeholder="ESP32 Hardware Docs"
                className="w-full h-10 px-3 rounded-lg border border-[#1677FF] bg-white dark:bg-[#0F172A] text-[13px] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                Description
              </label>
              <textarea
                value={kbDesc}
                maxLength={300}
                onChange={(e) => setKbDesc(e.target.value)}
                rows={4}
                placeholder="Describe what engineering manuals, datasheets, or SOPs this KB contains..."
                className="w-full p-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] focus:outline-none focus:border-[#1677FF]"
              />
              <p className="mt-1 text-right text-[11.5px] text-[#6B7280] tabular-nums">
                {kbDesc.length} / 300
              </p>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[13px] font-semibold text-[#111827] dark:text-white">
                Enable knowledge base
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={kbEnabled}
                onClick={() => setKbEnabled((v) => !v)}
                className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${
                  kbEnabled ? 'bg-[#1677FF]' : 'bg-[#D1D5DB] dark:bg-[#334155]'
                }`}
              >
                <span
                  className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                    kbEnabled ? 'translate-x-4.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKbModalOpen(false)}
                className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingKb || !kbName.trim()}
                onClick={handleSaveKb}
                className="h-9 px-4 rounded-lg bg-[#1677FF] text-white text-[13px] font-medium"
              >
                {savingKb ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
