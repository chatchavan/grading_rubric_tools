// ── §7  Download: CSV, Markdown ZIP, PDF ZIP, Rubric MD (JSON export → modals.js) ─

// ── Rubric download ────────────────────────────────────────────────────────────

// Reconstructs rubric markdown from the parsed rubricData array.
// Used as a fallback when no raw markdown was saved (e.g. default rubric).
function reconstructRubricMarkdown() {
    return rubricData.map(criterion => {
        const { head, description } = parseCriterionName(criterion.name);
        const nameLine = description ? `**${head}**: ${description}` : head;
        const options  = criterion.options
            .map(opt => `\t- (${opt.score}) ${opt.text}`)
            .join('\n');
        return `- ${nameLine}\n${options}`;
    }).join('\n');
}

function downloadRubricMd() {
    const raw      = loadFromLocalStorage(STORAGE_KEYS.rubricMarkdown);
    const content  = raw || reconstructRubricMarkdown();
    const slug     = activeProject ? activeProject.slug : 'rubric';
    downloadFile(content, `${slug}_rubric.md`, 'text/markdown');
}

function downloadCSV() {
    let csv = 'Student Name';
    rubricData.forEach(criterion => {
        csv += ',' + '"' + criterion.name + '"';
    });
    csv += ',Total Score,Notes\n';

    students.forEach(student => {
        if (student.name || Object.keys(student.scores).length > 0) {
            csv += '"' + (student.name || 'Unnamed Student') + '"';
            let totalScore = 0;

            rubricData.forEach((criterion, criterionIndex) => {
                const score = student.scores[criterionIndex];
                if (score) {
                    csv += ',' + score.score;
                    totalScore += score.score;
                } else {
                    csv += ',';
                }
            });

            const notesValue = (student.notes || '').replace(/"/g, '""');
            csv += ',' + totalScore + ',"' + notesValue + '"\n';
        }
    });

    downloadFile(csv, `grading_results_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv');
}


function downloadMarkdownZip() {
    const zip = new JSZip();
    let hasValidStudents = false;

    const courseName     = document.getElementById('courseName').value.trim();
    const assignmentName = document.getElementById('assignmentName').value.trim();

    students.forEach((student, studentIndex) => {
        if (student.name || Object.keys(student.scores).length > 0) {
            hasValidStudents = true;
            const studentName = student.name || `Author${String(studentIndex + 1).padStart(2, '0')}`;

            // ── Header ──────────────────────────────────────────────────────
            let markdown = assignmentName ? `# ${assignmentName}\n\n` : `# Grading Results\n\n`;
            markdown += `${studentName}\n\n`;

            // ── Score ────────────────────────────────────────────────────────
            let totalScore = 0;
            let rubricMarkdown = "";
            rubricData.forEach((criterion, criterionIndex) => {
                const score = student.scores[criterionIndex];
                rubricMarkdown += `\n\n- ${criterion.name}:${score ? '' : '  (not graded)'}\n`;
                criterion.options.forEach(option => {
                    const isSelected = score && score.score === option.score;
                    const pointer = isSelected ? '👉 ' : '';
                    rubricMarkdown += `\t- ${pointer}(${option.score}) ${option.text}\n`;
                });
                if (score) {
                    totalScore += score.score;
                }
            });

            markdown += `**Total Score: ${totalScore} / ${getMaxScore()}**\n${rubricMarkdown}\n`;

            // ── Notes ────────────────────────────────────────────────────────
            if (student.notes && student.notes.trim()) {
                markdown += `\n---\n\n**Notes:**\n\n${student.notes.trim()}\n`;
            }

            // ── Footer ───────────────────────────────────────────────────────
            markdown += `\n---\n\n${courseName || ''}\n`;

            // Clean filename by removing invalid characters
            const cleanFileName = studentName.replace(/[^a-zA-Z0-9_-]/g, '_');
            zip.file(`${cleanFileName}.md`, markdown);
        }
    });

    if (!hasValidStudents) {
        alert('No student data found to export.');
        return;
    }

    zip.generateAsync({ type: 'blob' }).then(blob =>
        saveBlob(blob, `grading_results_${new Date().toISOString().split('T')[0]}.zip`)
    );
}

// ── Formatted text in PDFs ────────────────────────────────────────────────────

// Inline Markdown → runs of equally formatted text: [{ text, bold, italic, code, strike, url }]
function markdownRuns(markdownText) {
    const root = document.createElement('template');
    root.innerHTML = RubricTextEditor.renderInline(markdownText); // escaped HTML
    const runs = [];
    (function walk(node, style) {
        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                runs.push({ ...style, text: child.data });
                return;
            }
            const add = {
                STRONG: { bold: true }, EM: { italic: true }, CODE: { code: true }, S: { strike: true },
                A: { url: child.getAttribute('href') }
            }[child.tagName];
            walk(child, { ...style, ...add });
        });
    })(root.content, {});
    return runs;
}

function setRunFont(doc, run) {
    const style = (run.bold ? 'bold' : '') + (run.italic ? 'italic' : '');
    doc.setFont(run.code ? 'courier' : 'helvetica', style || 'normal');
}

// Wraps inline Markdown to maxWidth at the current font size. Each line is a list of runs with their widths.
function layoutMarkdown(doc, markdownText, maxWidth, base = {}) {
    const mmPerUnit = doc.getFontSize() / doc.internal.scaleFactor;
    const measure = (run, text) => {
        setRunFont(doc, run);
        // No kerning, because doc.text() does not apply it. jsPDF's Helvetica widths are rounded about 0.6 % too
        // small, which would eat into the blank before the next run on a long line.
        const units = doc.getStringUnitWidth(text, { font: doc.internal.getFont(), doKerning: false });
        return units * mmPerUnit * (run.code ? 1 : 1.006);
    };
    const widthOf = pieces => pieces.reduce((sum, p) => sum + p.width, 0);
    const lines = [[]];
    let word = [];   // pieces without a blank between them; formatting can change inside a word
    let blank = null;

    const append = piece => {
        const line = lines[lines.length - 1];
        const last = line[line.length - 1];
        if (last && last.run === piece.run) {
            last.text += piece.text;
            last.width = measure(last.run, last.text);
        } else {
            line.push({ ...piece });
        }
    };
    const flushWord = () => {
        if (!word.length) return;
        const line = lines[lines.length - 1];
        if (line.length) {
            if (widthOf(line) + (blank ? blank.width : 0) + widthOf(word) > maxWidth) lines.push([]);
            else if (blank) append(blank);
        }
        word.forEach(piece => {
            if (widthOf(lines[lines.length - 1]) + piece.width <= maxWidth) { append(piece); return; }
            // a word longer than a line: break it anywhere
            for (const ch of piece.text) {
                const width = measure(piece.run, ch);
                const current = lines[lines.length - 1];
                if (current.length && widthOf(current) + width > maxWidth) lines.push([]);
                append({ run: piece.run, text: ch, width });
            }
        });
        word = [];
        blank = null;
    };

    markdownRuns(markdownText).forEach(r => {
        const run = { ...base, ...r };
        r.text.split(/(\s+)/).forEach(text => {
            if (!text) return;
            if (/^\s/.test(text)) {
                flushWord();
                blank = { run, text: ' ', width: measure(run, ' ') };
            } else {
                word.push({ run, text, width: measure(run, text) });
            }
        });
    });
    flushWord();
    return lines;
}

// Draws the lines of layoutMarkdown. x is the left edge, or the middle with { center: true }.
function drawMarkdownLines(doc, lines, x, y, lineHeight, { center = false } = {}) {
    const size = doc.getFontSize() * 0.3528; // mm
    lines.forEach((line, i) => {
        const baseline = y + i * lineHeight;
        let left = center ? x - line.reduce((sum, p) => sum + p.width, 0) / 2 : x;
        line.forEach(({ run, text, width }) => {
            setRunFont(doc, run);
            doc.text(text, left, baseline);
            if (run.strike) {
                doc.setDrawColor(doc.getTextColor());
                doc.setLineWidth(0.2);
                doc.line(left, baseline - size * 0.25, left + width, baseline - size * 0.25);
            }
            if (run.url) doc.link(left, baseline - size * 0.8, width, size, { url: run.url });
            left += width;
        });
    });
}

function downloadPDFZip() {
    if (typeof window.jspdf === 'undefined') {
        alert('PDF library is still loading. Please try again in a moment.');
        return;
    }

    const validStudents = students.filter(s => s.name || Object.keys(s.scores).length > 0);
    if (validStudents.length === 0) {
        alert('No student data found to export.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const zip = new JSZip();

    // Read PDF header fields once (same for every student)
    const courseName     = document.getElementById('courseName').value.trim();
    const assignmentName = document.getElementById('assignmentName').value.trim();

    // Convert hex colour to [r,g,b]
    function rgb(hex) {
        return [parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16)];
    }

    validStudents.forEach(student => {
        const studentName = student.name || 'Unnamed Student';
        const doc  = new jsPDF({ unit: 'mm', format: 'a4' });

        const PH = 297, ML = 15, MT = 18, MB = 15, CW = 180;
        let y = MT;

        // Start a new page if the next block won't fit
        function guard(need) {
            if (y + need > PH - MB) { doc.addPage(); y = MT; }
        }

        // ── Course / Assignment header bar ────────────────────────
        if (courseName || assignmentName) {
            doc.setFillColor(241, 243, 245);          // #f1f3f5 light gray
            doc.roundedRect(ML, y, CW, 9, 1.5, 1.5, 'F');
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor(108, 117, 125);           // #6c757d muted
            if (courseName)     doc.text(courseName,     ML + 4,        y + 6);
            if (assignmentName) doc.text(assignmentName, ML + CW - 4,   y + 6, { align: 'right' });
            y += 20;
        }

        // ── Student name ──────────────────────────────────────────
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.setTextColor(...rgb('#2c3e50'));
        doc.text(studentName, ML, y);
        y += 5;

        // ── Score bar ─────────────────────────────────────────────
        const totalScore  = Object.values(student.scores).reduce((s, v) => s + v.score, 0);
        const maxScore    = getMaxScore();
        const selCount    = Object.keys(student.scores).length;
        const allDone     = selCount === rubricData.length;

        doc.setFillColor(...(allDone ? rgb('#28a745') : rgb('#ffc107')));
        doc.roundedRect(ML, y, CW, 10, 2, 2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(...(allDone ? [255,255,255] : rgb('#212529')));
        const scoreLabel = `Total Score: ${totalScore} / ${maxScore}` +
            (allDone ? '' : `   (${selCount} of ${rubricData.length} criteria scored)`);
        doc.text(scoreLabel, ML + CW / 2, y + 6.5, { align: 'center' });
        y += 17;

        // Draw a criterion header bar (bold head + optional lighter description) and advance y
        function drawCriterionHeader(headLines, descLines, hH) {
            doc.setFontSize(10);
            doc.setFillColor(...rgb('#495057'));
            doc.roundedRect(ML, y, CW, hH, 2, 2, 'F');
            doc.setTextColor(255, 255, 255);
            drawMarkdownLines(doc, [...headLines, ...descLines], ML + 4, y + 6.5, 4.5);
            y += hH + 1;
        }

        // ── Rubric criteria ───────────────────────────────────────
        rubricData.forEach((criterion, ci) => {
            const savedScore = student.scores[ci];

            // Measure header — split bold head and lighter description
            doc.setFontSize(10);
            const { head, description } = parseCriterionName(criterion.name);
            const headLines = layoutMarkdown(doc, head, CW - 8, { bold: true });
            const descLines = description ? layoutMarkdown(doc, description, CW - 8) : [];
            const hH = (headLines.length + descLines.length) * 5 + 5;

            if (isColumnLayout) {
                // ── Column mode: all options side-by-side ──────────────
                const N    = criterion.options.length;
                const gap  = 2;
                const colW = (CW - gap * (N - 1)) / N;

                // Measure tallest option text so all columns share one height
                doc.setFontSize(8);
                const optLines = criterion.options.map(opt => layoutMarkdown(doc, opt.text, colW - 6));
                const maxLines = Math.max(1, ...optLines.map(ls => ls.length));

                const lineH8   = 8 * 0.3528 * 1.15;   // ≈ 3.25 mm/line at 8 pt
                const badgeH   = 7;
                const innerGap = 3;
                const colH     = 4 + badgeH + innerGap + maxLines * lineH8 + 4;

                // Guard once for header + columns together
                guard(hH + 1 + colH + 2);

                drawCriterionHeader(headLines, descLines, hH);

                // Draw columns
                criterion.options.forEach((option, oi) => {
                    const isSelected = savedScore && savedScore.score === option.score;
                    const colX = ML + oi * (colW + gap);

                    doc.setFillColor(...(isSelected ? rgb('#007bff') : [255, 255, 255]));
                    doc.roundedRect(colX, y, colW, colH, 1.5, 1.5, 'F');
                    if (!isSelected) {
                        doc.setDrawColor(220, 224, 230);
                        doc.setLineWidth(0.2);
                        doc.roundedRect(colX, y, colW, colH, 1.5, 1.5, 'S');
                    }

                    const bW = Math.min(colW * 0.55, 22);
                    const bX = colX + colW / 2 - bW / 2;
                    doc.setFillColor(...(isSelected ? [255, 255, 255] : rgb('#28a745')));
                    doc.roundedRect(bX, y + 4, bW, badgeH, 1.5, 1.5, 'F');
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9);
                    doc.setTextColor(...(isSelected ? rgb('#007bff') : [255, 255, 255]));
                    doc.text(String(option.score), colX + colW / 2, y + 4 + badgeH - 2.2, { align: 'center' });

                    doc.setFontSize(8);
                    doc.setTextColor(...(isSelected ? [255, 255, 255] : [50, 50, 50]));
                    const textY  = y + 4 + badgeH + innerGap + 3;
                    drawMarkdownLines(doc, optLines[oi], colX + colW / 2, textY, lineH8, { center: true });
                });

                y += colH + 4;

            } else {
                // ── Row mode: one option per row ──────────────────────
                // Pre-measure every option so we can guard once for the whole criterion
                doc.setFontSize(9);
                const optSizes = criterion.options.map(opt => {
                    const oLines = layoutMarkdown(doc, opt.text, CW - 22);
                    return { oLines, oH: Math.max(10, oLines.length * 4 + 6) };
                });
                const totalOptH = optSizes.reduce((sum, { oH }) => sum + oH + 2, 0);

                // Guard once for header + all option rows together
                guard(hH + 1 + totalOptH);

                drawCriterionHeader(headLines, descLines, hH);

                // Draw option rows
                optSizes.forEach(({ oLines, oH }, oi) => {
                    const option     = criterion.options[oi];
                    const isSelected = savedScore && savedScore.score === option.score;

                    doc.setFillColor(...(isSelected ? rgb('#007bff') : [255, 255, 255]));
                    doc.roundedRect(ML, y, CW, oH, 1.5, 1.5, 'F');
                    if (!isSelected) {
                        doc.setDrawColor(220, 224, 230);
                        doc.setLineWidth(0.2);
                        doc.roundedRect(ML, y, CW, oH, 1.5, 1.5, 'S');
                    }

                    doc.setFillColor(...(isSelected ? [255, 255, 255] : rgb('#28a745')));
                    doc.roundedRect(ML + 2, y + oH/2 - 3.5, 10, 7, 1.5, 1.5, 'F');
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.setTextColor(...(isSelected ? rgb('#007bff') : [255, 255, 255]));
                    doc.text(String(option.score), ML + 7, y + oH/2 + 1.2, { align: 'center' });

                    doc.setFontSize(9);
                    doc.setTextColor(...(isSelected ? [255, 255, 255] : [50, 50, 50]));
                    const tY = y + (oH - oLines.length * 4) / 2 + 3.5;
                    drawMarkdownLines(doc, oLines, ML + 15, tY, 9 * 0.3528 * 1.15);

                    y += oH + 2;
                });
            }

            y += 4; // gap between criteria
        });

        // ── Notes section ─────────────────────────────────────────
        const studentNotes = (student.notes || '').trim();
        if (studentNotes) {
            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal'); // measured with the font it is drawn in
            const noteLines = doc.splitTextToSize(studentNotes, CW - 8);
            const noteLabelH = 7;
            const noteBodyH  = noteLines.length * 4 + 6;
            const noteTotalH = noteLabelH + noteBodyH + 4;

            guard(noteTotalH);

            // Label bar
            doc.setFillColor(241, 243, 245);
            doc.roundedRect(ML, y, CW, noteLabelH, 1.5, 1.5, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(108, 117, 125);
            doc.text('Notes', ML + 4, y + 5);
            y += noteLabelH + 1;

            // Body box
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(220, 224, 230);
            doc.setLineWidth(0.2);
            doc.roundedRect(ML, y, CW, noteBodyH, 1.5, 1.5, 'FD');
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor(50, 50, 50);
            doc.text(noteLines, ML + 4, y + 5);
            y += noteBodyH + 4;
        }

        // Add "page X of Y" to the bottom-right of every page
        const totalPages = doc.getNumberOfPages();
        for (let p = 1; p <= totalPages; p++) {
            doc.setPage(p);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(150, 150, 150);
            doc.text(`page ${p} of ${totalPages}`, ML + CW, PH - 6, { align: 'right' });
        }

        const cleanName = studentName.replace(/[^a-zA-Z0-9_-]/g, '_');
        zip.file(`${cleanName}.pdf`, doc.output('blob'));
    });

    zip.generateAsync({ type: 'blob' }).then(blob =>
        saveBlob(blob, `grading_pdf_${new Date().toISOString().split('T')[0]}.zip`)
    );
}

function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function downloadFile(content, filename, contentType) {
    saveBlob(new Blob([content], { type: contentType }), filename);

    /* text area JSON export (for using on iPad) — currently unused
    let exportTextarea = document.querySelector("#export");

    if(!exportTextarea) {
        exportTextarea = document.createElement("textarea");
        exportTextarea.setAttribute('id', 'export');
        document.body.appendChild(exportTextarea);

        const copyBtn = document.createElement("button");
        copyBtn.innerHTML = "Copy";
        copyBtn.setAttribute('type', 'button');
        copyBtn.setAttribute('class', 'download-button');

        copyBtn.addEventListener("click", function() {
          var copyText = document.querySelector("#export");
          copyText.select();
          document.execCommand("copy");
        });
        document.body.appendChild(copyBtn);
    }

    exportTextarea.value = content;
    */
}
