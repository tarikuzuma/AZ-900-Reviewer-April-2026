import { useState, useEffect, useRef, useMemo } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { PDFDocument, rgb } from "pdf-lib";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

// Set up PDF.js worker for Vite
pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

interface PdfQuestion {
  type: string;
  questionNos: number[];
  primaryQuestionNo: number;
  questionText: string;
  answerText?: string | null;
  explanationText?: string;
  source?: {
    start_page: number;
    end_page: number;
  };
}

interface PdfModeViewerProps {
  mode: "hotspot" | "dragdrop";
  pdfUrl: string;
  poolQuestions: PdfQuestion[];
  count: number;
  onBack: () => void;
}

// Fisher-Yates shuffle with seed
function shuffleArray<T>(array: T[], seed: number): T[] {
  const arr = [...array];
  let currentSeed = seed;
  
  const random = () => {
    currentSeed = (currentSeed * 9301 + 49297) % 233280;
    return currentSeed / 233280;
  };

  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export default function PdfModeViewer({
  mode,
  pdfUrl,
  poolQuestions,
  count,
  onBack,
}: PdfModeViewerProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [visited, setVisited] = useState<Set<number>>(new Set([0]));
  const [isDownloading, setIsDownloading] = useState(false);
  const [pageWidth, setPageWidth] = useState<number>(900);
  const [highlightBox, setHighlightBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const pdfScrollRef = useRef<HTMLDivElement>(null);
  const pageWrapperRef = useRef<HTMLDivElement>(null);

  // Generate randomized question set (stable for session)
  const randomizedQuestions = useMemo(() => {
    const seed = parseInt(sessionStorage.getItem(`pdf-seed-${mode}`) || `${Date.now()}`);
    sessionStorage.setItem(`pdf-seed-${mode}`, seed.toString());
    
    const filtered = poolQuestions.filter(q => 
      mode === "hotspot" ? q.type === "HOTSPOT" : q.type === "DRAG_DROP"
    );
    const shuffled = shuffleArray(filtered, seed);
    return shuffled.slice(0, Math.min(count, filtered.length));
  }, [poolQuestions, count, mode]);

  const currentQuestion = randomizedQuestions[currentIndex];

  // Use real page from question metadata (react-pdf is 1-indexed)
  const currentPageNumber = useMemo(() => {
    if (!currentQuestion?.source?.start_page) {
      // Fallback to estimation if no source
      return Math.max(1, Math.floor((currentQuestion?.primaryQuestionNo || 1) / 2) + 1);
    }
    return currentQuestion.source.start_page + 1; // Convert 0-indexed to 1-indexed
  }, [currentQuestion]);

  const onDocumentLoadSuccess = ({ numPages }: { numPages: number }) => {
    setNumPages(numPages);
  };

  // Find question text in PDF and scroll/highlight
  const findAndHighlight = async (retries = 10) => {
    if (!pdfScrollRef.current || !pageWrapperRef.current || !currentQuestion) return;

    const textLayer = pageWrapperRef.current.querySelector('.react-pdf__Page__textContent');
    if (!textLayer) {
      if (retries > 0) {
        setTimeout(() => findAndHighlight(retries - 1), 150);
      } else {
        // Fallback: scroll to top of page and clear highlight
        if (pdfScrollRef.current) {
          pdfScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
        setHighlightBox(null);
      }
      return;
    }

    const spans = Array.from(textLayer.querySelectorAll('span')) as HTMLElement[];
    const questionNo = currentQuestion.primaryQuestionNo;
    
    // Find span containing "Question:" and the question number
    let targetSpan = spans.find(span => {
      const text = span.textContent || '';
      return text.includes('Question:') && text.includes(String(questionNo));
    });

    // Fallback: find any span with question number
    if (!targetSpan) {
      targetSpan = spans.find(span => {
        const text = span.textContent || '';
        return text.includes(String(questionNo));
      });
    }

    if (!targetSpan) {
      if (retries > 0) {
        setTimeout(() => findAndHighlight(retries - 1), 150);
      }
      return;
    }

    // Scroll container to position question near bottom (75% down)
    const containerRect = pdfScrollRef.current.getBoundingClientRect();
    const spanRect = targetSpan.getBoundingClientRect();
    const currentScrollTop = pdfScrollRef.current.scrollTop;
    const offsetTop = (spanRect.top - containerRect.top) + currentScrollTop;
    const targetScrollTop = offsetTop - (pdfScrollRef.current.clientHeight * 0.75);
    
    pdfScrollRef.current.scrollTo({
      top: Math.max(0, targetScrollTop),
      behavior: 'smooth'
    });

    // Compute highlight box relative to page wrapper
    const pageRect = pageWrapperRef.current.getBoundingClientRect();
    const left = Math.max(0, spanRect.left - pageRect.left - 10);
    const top = Math.max(0, spanRect.top - pageRect.top - 10);
    const width = Math.min(pageRect.width - 20, spanRect.width + 200);
    const height = spanRect.height + 140; // Cover multiple lines

    setHighlightBox({ left, top, width, height });
  };

  // Find and highlight when question changes
  useEffect(() => {
    if (currentQuestion) {
      setHighlightBox(null); // Clear previous highlight
      findAndHighlight();
    }
  }, [currentIndex, currentQuestion, currentPageNumber]);

  // Adjust page width on resize
  useEffect(() => {
    const handleResize = () => {
      const container = pageContainerRef.current;
      if (container) {
        setPageWidth(Math.min(container.clientWidth - 40, 1200));
      }
    };
    
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handlePrevious = () => {
    if (currentIndex > 0) {
      const newIndex = currentIndex - 1;
      setCurrentIndex(newIndex);
      setVisited(prev => new Set(prev).add(newIndex));
    }
  };

  const handleNext = () => {
    if (currentIndex < randomizedQuestions.length - 1) {
      const newIndex = currentIndex + 1;
      setCurrentIndex(newIndex);
      setVisited(prev => new Set(prev).add(newIndex));
    }
  };

  const handleJumpTo = (index: number) => {
    setCurrentIndex(index);
    setVisited(prev => new Set(prev).add(index));
  };

  const handleDownloadHighlightedPdf = async () => {
    if (isDownloading) return;
    
    setIsDownloading(true);
    try {
      // Fetch the original PDF
      const existingPdfBytes = await fetch(pdfUrl).then(res => res.arrayBuffer());
      const pdfDoc = await PDFDocument.load(existingPdfBytes);
      
      // Add highlights for all visited questions
      visited.forEach((visitedIdx) => {
        const question = randomizedQuestions[visitedIdx];
        if (!question?.source?.start_page) return;
        
        // Use real page (already 0-indexed for pdf-lib)
        const pageNum = question.source.start_page;
        
        if (pageNum >= 0 && pageNum < pdfDoc.getPageCount()) {
          const page = pdfDoc.getPage(pageNum);
          const { height } = page.getSize();
          
          // Draw a yellow semi-transparent rectangle in lower portion
          page.drawRectangle({
            x: 50,
            y: height * 0.25,
            width: 500,
            height: height * 0.35,
            color: rgb(1, 1, 0),
            opacity: 0.3,
            borderColor: rgb(1, 0.84, 0),
            borderWidth: 2,
          });
        }
      });
      
      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = url;
      link.download = `pl900-${mode}-highlighted.pdf`;
      link.click();
      
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error creating highlighted PDF:', error);
      alert('Failed to create highlighted PDF. Please try again.');
    } finally {
      setIsDownloading(false);
    }
  };

  if (!currentQuestion) {
    return (
      <div className="card">
        <h2>No questions available</h2>
        <button className="btn" onClick={onBack}>Back to Home</button>
      </div>
    );
  }

  return (
    <div className="pdf-mode-viewer">
      {/* Top Controls */}
      <div className="pdf-controls">
        <button className="btn" onClick={onBack}>← Back to Home</button>
        
        <div className="pdf-nav-controls">
          <button 
            className="btn" 
            onClick={handlePrevious}
            disabled={currentIndex === 0}
          >
            ← Prev
          </button>
          
          <span className="pdf-position">
            {currentIndex + 1} / {randomizedQuestions.length}
          </span>
          
          <button 
            className="btn" 
            onClick={handleNext}
            disabled={currentIndex === randomizedQuestions.length - 1}
          >
            Next →
          </button>
        </div>

        <select 
          className="input pdf-jump-select"
          value={currentIndex}
          onChange={(e) => handleJumpTo(parseInt(e.target.value))}
        >
          {randomizedQuestions.map((q, idx) => (
            <option key={idx} value={idx}>
              Q{idx + 1}: #{q.primaryQuestionNo} {visited.has(idx) ? '✓' : ''}
            </option>
          ))}
        </select>

        <button 
          className="btn btn-download"
          onClick={handleDownloadHighlightedPdf}
          disabled={isDownloading}
        >
          {isDownloading ? 'Generating...' : '⬇ Download PDF'}
        </button>
      </div>

      {/* Question Info */}
      <div className="pdf-question-info">
        <h3>Question #{currentQuestion.primaryQuestionNo}</h3>
        <p className="muted">
          Type: {mode === "hotspot" ? "Hotspot" : "Drag & Drop"} | 
          Page: ~{currentPageNumber}
        </p>
      </div>

      {/* PDF Viewer with Highlight */}
      <div className="pdf-container" ref={pageContainerRef}>
        <div className="pdf-scroll" ref={pdfScrollRef}>
          <Document
            file={pdfUrl}
            onLoadSuccess={onDocumentLoadSuccess}
            onLoadError={(error) => console.error('Error loading PDF:', error)}
            loading={
              <div className="pdf-loading">
                <p>Loading PDF...</p>
              </div>
            }
          >
            <div className="pdf-page-wrapper" ref={pageWrapperRef}>
              <Page 
                pageNumber={currentPageNumber}
                width={pageWidth}
                renderTextLayer={true}
                renderAnnotationLayer={false}
                onRenderSuccess={() => {
                  // Trigger search after page renders
                  setTimeout(() => findAndHighlight(), 100);
                }}
                loading={
                  <div className="pdf-loading">
                    <p>Loading page {currentPageNumber}...</p>
                  </div>
                }
              />
              
              {/* Dynamic Highlight Overlay */}
              {highlightBox && (
                <div
                  className="pdf-highlight-overlay"
                  style={{
                    left: highlightBox.left,
                    top: highlightBox.top,
                    width: highlightBox.width,
                    height: highlightBox.height,
                  }}
                />
              )}
            </div>
          </Document>
        </div>
      </div>

      <style>{`
        .pdf-mode-viewer {
          padding: 20px;
          max-width: 1400px;
          margin: 0 auto;
        }

        .pdf-controls {
          display: flex;
          gap: 12px;
          align-items: center;
          justify-content: space-between;
          padding: 16px;
          background: var(--card-bg);
          border-radius: 8px;
          margin-bottom: 20px;
          flex-wrap: wrap;
        }

        .pdf-nav-controls {
          display: flex;
          gap: 12px;
          align-items: center;
        }

        .pdf-position {
          font-weight: 600;
          min-width: 80px;
          text-align: center;
        }

        .pdf-jump-select {
          min-width: 200px;
        }

        .btn-download {
          white-space: nowrap;
        }

        .pdf-question-info {
          padding: 16px;
          background: var(--card-bg);
          border-radius: 8px;
          margin-bottom: 20px;
        }

        .pdf-question-info h3 {
          margin: 0 0 8px 0;
          color: var(--primary);
        }

        .pdf-container {
          background: var(--card-bg);
          border-radius: 8px;
          padding: 20px;
          display: flex;
          justify-content: center;
          min-height: 800px;
        }

        .pdf-scroll {
          height: calc(100vh - 220px);
          overflow: auto;
          width: 100%;
          display: flex;
          justify-content: center;
        }

        .pdf-loading {
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 400px;
          color: var(--text-muted);
        }

        .pdf-page-wrapper {
          position: relative;
          display: inline-block;
        }

        .react-pdf__Document {
          display: flex;
          flex-direction: column;
          align-items: center;
        }

        .react-pdf__Page {
          box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
          margin-bottom: 20px;
        }

        .react-pdf__Page__canvas {
          max-width: 100%;
          height: auto !important;
        }

        .react-pdf__Page__textContent {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
        }

        /* Dynamic highlight overlay */
        .pdf-highlight-overlay {
          position: absolute;
          background: rgba(255, 255, 0, 0.3);
          border: 2px solid rgba(255, 215, 0, 0.9);
          pointer-events: none;
          z-index: 100;
          animation: highlight-pulse 2s ease-in-out infinite;
          box-shadow: 0 0 10px rgba(255, 215, 0, 0.5);
        }

        @keyframes highlight-pulse {
          0%, 100% {
            opacity: 0.25;
          }
          50% {
            opacity: 0.4;
          }
        }

        @media (max-width: 768px) {
          .pdf-mode-viewer {
            padding: 10px;
          }

          .pdf-controls {
            flex-direction: column;
            gap: 12px;
          }

          .pdf-nav-controls {
            width: 100%;
            justify-content: center;
          }

          .pdf-jump-select {
            width: 100%;
          }

          .btn-download {
            width: 100%;
          }
        }
      `}</style>
    </div>
  );
}
