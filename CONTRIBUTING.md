# Contributing to LISA Core

Contributions from students, researchers, and open-source developers are welcome!

## Getting Started

1. Fork this repository and clone your fork.
2. Make sure you have **Node.js 20+** installed.
3. Run the test suite:
   ```bash
   npm test
   ```
4. Create a feature branch (`git checkout -b feat/your-improvement`), add tests for your changes, and open a Pull Request.

## Guidelines

- Keep `lisa-core` lightweight and free of platform-specific or UI-framework dependencies.
- All unit tests (`npm test`) must pass before merging.
- Clearly document any new provider adapters, routing rules, or vault helpers.
