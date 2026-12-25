import React, { useState, useRef, useEffect } from 'react';
import { Upload, X, FileText, CheckCircle2, AlertCircle } from 'lucide-react';
import { storageApi } from '../utils/storageApi';

const MIME_BY_EXT = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  epub: 'application/epub+zip',
  md: 'text/plain',
};

function formatFileSize(bytes = 0) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function AddFileModal({ isOpen, onClose, onFileAdded }) {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState(null);

  const abortRef = useRef(null);
  const activeSessionRef = useRef(null);

  const resetAndClose = () => {
    if (abortRef.current) {
      abortRef.current();
      abortRef.current = null;
    }
    if (activeSessionRef.current) {
      const sid = activeSessionRef.current;
      activeSessionRef.current = null;
      storageApi.abortUpload(sid).catch(() => {});
    }
    setDragActive(false);
    setSelectedFile(null);
    setUploading(false);
    setProgress(0);
    setError(null);
    onClose();
  };

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current();
    };
  }, []);

  if (!isOpen) return null;

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  };

  const handleChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      handleFileSelected(e.target.files[0]);
    }
    e.target.value = '';
  };

  const handleFileSelected = (file) => {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['pdf', 'docx', 'txt', 'epub', 'md'].includes(ext)) {
      setError('Please upload a PDF, DOCX, TXT, EPUB, or Markdown file.');
      return;
    }
    setError(null);
    setSelectedFile(file);
  };

  const handleUpload = async () => {
    if (!selectedFile || uploading) return;
    setUploading(true);
    setError(null);
    setProgress(5);

    const fileToUpload = selectedFile;
    const ext = fileToUpload.name.split('.').pop()?.toLowerCase() || 'pdf';
    const mimeType = fileToUpload.type || MIME_BY_EXT[ext] || 'application/octet-stream';
    const uploadFilename = ext === 'md' ? fileToUpload.name.replace(/\.md$/i, '.txt') : fileToUpload.name;

    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      const initData = await storageApi.initiateUpload({
        filename: uploadFilename,
        mimeType,
        fileSizeBytes: fileToUpload.size,
        idempotencyKey,
      });

      activeSessionRef.current = initData.upload_session_id;
      setProgress(15);

      await storageApi.uploadToS3({
        upload: initData.upload,
        file: fileToUpload,
        onProgress: (pct) => setProgress(15 + Math.round(pct * 0.75)),
        onAbortRef: abortRef,
      });

      setProgress(95);
      const doc = await storageApi.completeUpload(initData.upload_session_id);
      activeSessionRef.current = null;
      abortRef.current = null;
      setProgress(100);

      if (onFileAdded) {
        onFileAdded({
          id: doc.id,
          name: doc.display_name || fileToUpload.name,
          title: (doc.display_name || fileToUpload.name).replace(/\.[^/.]+$/, ''),
          format: doc.file_extension || (ext === 'md' ? 'txt' : ext),
          author: 'Uploaded by you',
          type: 'E-book',
          sizeBytes: doc.size_bytes || fileToUpload.size,
          size: formatFileSize(doc.size_bytes || fileToUpload.size),
          status: doc.status,
        });
      }
      resetAndClose();
    } catch (err) {
      if (activeSessionRef.current) {
        const sid = activeSessionRef.current;
        activeSessionRef.current = null;
        storageApi.abortUpload(sid).catch(() => {});
      }
      abortRef.current = null;
      setUploading(false);
      setProgress(0);
      setError(err?.message || 'Upload failed. Please sign in and try again.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={resetAndClose}
    >
      <div
        className="w-full max-w-lg bg-white border border-[#E5E5EA] rounded-3xl shadow-2xl p-6 relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={resetAndClose}
          aria-label="Close"
          className="absolute top-4 right-4 p-1.5 rounded-full text-[#64606E] hover:text-[#141416] hover:bg-[#F3F4F6]"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="font-editorial text-2xl font-bold text-[#141416] tracking-tight mb-1">
          Add Book or Document
        </h3>
        <p className="text-xs text-[#52525B] mb-5">
          Upload your reading materials. S3 cloud storage &amp; accessible reading formats supported.
        </p>

        {/* Dropzone */}
        <div
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all ${
            dragActive
              ? 'border-[#4B3AE8] bg-[#EFEBFD]/50'
              : 'border-[#DCDCE2] hover:border-[#4B3AE8]/60 bg-white'
          }`}
        >
          <input
            type="file"
            id="file-upload"
            accept=".pdf,.docx,.txt,.epub,.md"
            className="hidden"
            onChange={handleChange}
          />
          <label htmlFor="file-upload" className="cursor-pointer flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-[#EFEBFD] flex items-center justify-center text-[#4B3AE8] mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-[#141416] mb-1">
              Drag &amp; drop your file here, or <span className="text-[#4B3AE8] underline">browse</span>
            </p>
            <p className="text-xs text-[#64606E]">
              Supports PDF, DOCX, TXT, EPUB, Markdown (Up to 50MB)
            </p>
          </label>
        </div>

        {error && (
          <div className="mt-3 flex items-center gap-2 text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg border border-rose-200">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {selectedFile && !error && (
          <div className="mt-4 p-3 bg-white border border-[#E5E5EA] rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-3 truncate">
              <FileText className="w-5 h-5 text-[#4B3AE8] flex-shrink-0" />
              <div className="truncate">
                <p className="text-xs font-bold text-[#141416] truncate">{selectedFile.name}</p>
                <p className="text-[10px] text-[#64606E]">
                  {(selectedFile.size / 1024).toFixed(0)} KB
                </p>
              </div>
            </div>
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
          </div>
        )}

        {uploading && (
          <div className="mt-4">
            <div className="flex justify-between text-xs text-[#64606E] mb-1">
              <span>Uploading to cloud storage...</span>
              <span>{progress}%</span>
            </div>
            <div className="w-full h-1.5 bg-[#ECECF2] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#4B3AE8] transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={resetAndClose}
            className="px-4 py-2 rounded-full text-xs font-bold text-[#52525B] hover:text-[#141416] hover:bg-[#F3F4F6] transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleUpload}
            disabled={!selectedFile || uploading}
            className="px-5 py-2 rounded-full text-xs font-bold bg-[#3A2AD9] text-white hover:bg-[#3021C2] disabled:opacity-40 transition-all shadow-sm"
          >
            {uploading ? 'Processing...' : 'Upload File'}
          </button>
        </div>
      </div>
    </div>
  );
}
