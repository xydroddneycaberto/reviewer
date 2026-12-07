# Personal AI-Powered Quiz & Exam Reviewer

A personal study platform designed to turn learning materials into AI-assisted quizzes and examinations. The application brings study material management, question generation, assessment creation, and learning review tools into one workspace.

> **Project status:** In development  
> **Development progress:** Phases 1–6 completed. Phase 7 is next.

## Overview

The goal of this project is to make studying more organized and effective. Users can upload learning materials, generate questions from their content, manage a reusable question bank, build quizzes and examinations, and monitor their learning progress.

The application is being developed as a responsive, secure, production-oriented platform rather than a static prototype.

## Features

The project is planned around the following modules:

- **Authentication:** Account registration, login, logout, password recovery, and persistent sessions.
- **Dashboard:** Study statistics, recent activity, performance trends, and shortcuts to common tasks.
- **Study Materials:** Upload, organize, preview, and manage learning materials, with text extraction and OCR support where practical.
- **AI Quiz Generation:** Generate source-grounded questions and flashcards using Google Gemini, with validation and review before saving.
- **Question Bank:** Create, edit, delete, search, filter, and reuse manual or AI-generated questions.
- **Assessment Builder:** Create and configure quizzes or examinations, select questions, set assessment options, randomize where appropriate, and preview before saving.
- **Examination Interface (upcoming):** Timed assessments, question navigation, answer autosave, attempt recovery, and submission.
- **Results & Analytics (upcoming):** Scores, answer review, historical performance, and weak-topic analysis.
- **Review Tools (upcoming):** Mistake review, retries, flashcards, and review tracking.

Supported question formats are intended to include multiple choice, true or false, identification, fill in the blanks, matching type, and short answer.

## Technology Stack

| Area | Technology |
|---|---|
| Frontend | HTML5, CSS3, Vanilla JavaScript (ES6+) |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| File Storage | Supabase Storage |
| Backend | Supabase Edge Functions |
| AI Integration | Google Gemini API Free Tier |
| Hosting | Cloudflare Pages |
| Version Control | GitHub |

### Document Processing

- **PDF:** PDF.js
- **DOCX:** Mammoth.js
- **PPTX:** JSZip and XML parsing
- **TXT:** FileReader
- **CSV:** Lightweight CSV parser
- **OCR:** Tesseract.js

The project avoids frontend frameworks and unnecessary dependencies in accordance with its original requirements.

## AI Integration

AI requests follow this flow:

`Frontend → Supabase Edge Function → Gemini API → Validated Response → Supabase`

The `generate-quiz` Supabase Edge Function is intended to handle Gemini requests. The Gemini API key must be stored as a Supabase Edge Function Secret named `GEMINI_API_KEY`, never in frontend code or the repository.

Generated content should be validated and reviewed before it is saved. Manual question creation and assessment features should remain usable even when AI generation is unavailable or a free-tier quota is reached.

## Development Progress

Development is organized into ten sequential phases. Each phase is intended to be implemented and tested before moving to the next.

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation | Complete |
| 2 | Authentication & Dashboard | Complete |
| 3 | Study Materials | Complete |
| 4 | AI Integration | Complete |
| 5 | Question Bank | Complete |
| 6 | Assessment Builder | Complete |
| 7 | Examination Interface | Planned |
| 8 | Results & Analytics | Planned |
| 9 | Review Tools | Planned |
| 10 | QA & Deployment | Planned |

**Current milestone:** Phase 6, Assessment Builder, is complete. The next development phase is Phase 7, Examination Interface.

## Planned Database Structure

The Supabase database is designed around these core tables:

`profiles`, `subjects`, `topics`, `study_materials`, `extracted_content`, `question_sets`, `questions`, `question_options`, `assessments`, `assessment_questions`, `assessment_attempts`, `attempt_answers`, `results`, `flashcards`, `flashcard_reviews`, `study_progress`, and `ai_usage_logs`.

Refer to the project's Supabase migrations and configuration for the actual implemented schema.

## Security

Security is a core project requirement:

- Use Supabase Row Level Security (RLS) to enforce data ownership.
- Apply appropriate database and Storage access policies.
- Validate and authorize backend operations.
- Protect Edge Functions against unauthorized requests and excessive usage.
- Keep service-role keys and AI credentials out of frontend code and Git.
- Validate uploaded files and user inputs.
- Calculate and verify assessment results using trusted application logic, not client-submitted correctness values.

Never commit real API keys, passwords, service-role keys, or other secrets.

## Getting Started

### Prerequisites

- A modern web browser.
- A GitHub account and Git.
- A Supabase project.
- A Google AI Studio API key for Gemini features.
- Node.js/npm only if required by the project's local tooling or scripts.

### Setup

1. Clone the repository:

   ```bash
   git clone https://github.com/xydroddneycaberto/reviewer.git
   cd reviewer
   ```

2. Open the project in your preferred code editor.

3. Configure the Supabase project using the project's SQL migrations and setup files.

4. Configure the required Supabase project URL and public/anon key in the application's expected configuration location. Follow the variable names used by the project; do not commit private credentials.

5. Add the Gemini API key to Supabase Edge Function Secrets as `GEMINI_API_KEY`. Do not place it in browser JavaScript.

6. Run the project using the local development method documented by its current source files.

> **Note:** Exact environment variable names, local run commands, and deployment settings should follow the repository's implementation. They are intentionally not guessed here.

## Deployment

The planned hosting platform is Cloudflare Pages. Connect the GitHub repository to Cloudflare Pages and configure the build/output settings to match the project's actual structure. Configure any required public frontend environment values in the Cloudflare project settings.

Keep Gemini credentials in Supabase Edge Function Secrets, not Cloudflare frontend variables or committed files.

## Project Principles

- Work phase by phase and verify each phase before proceeding.
- Preserve existing working functionality.
- Use modular, reusable, maintainable code.
- Connect features to real backend and database operations.
- Avoid fake statistics, placeholder pages, and nonfunctional controls.
- Validate inputs and handle failures gracefully.
- Respect free-tier quotas and service availability; unlimited free usage is not guaranteed.
- Do not introduce paid services or automatic paid AI fallbacks.

## License

No license has been specified yet. All rights remain with the project owner unless a license is added to this repository.
