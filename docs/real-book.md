# Real-book check

A second run against a full-length public-domain book, not the generated fixture:
Project Gutenberg's *Pride and Prejudice* (`pride-and-prejudice.epub`, EPUB 3).

- Title in the reader: **Pride and Prejudice**
- Metadata line: Jane Austen · Chapter 1 of 17
- Spine documents parsed: 17
- Table of contents entries: 63
- Followed the contents entry “Chapter I.”
- First chapter rendered: 30823 characters, beginning “The Project Gutenberg eBook of Pride and Prejudice
    
This eBook is for the use of anyon…”
- Headings in that chapter: The Project Gutenberg eBook of Pride and Prejudice · PRIDE.
and
PREJUDICE · PREFACE. · List of Illustrations.
- Images in that chapter: 0

This book packs many chapters into each XHTML file (so the spine has 17 documents for 61
chapters); BookBat renders the document and jumps to the anchor the contents entry names.

![Pride and Prejudice in BookBat](screenshots/06-real-book.png)
