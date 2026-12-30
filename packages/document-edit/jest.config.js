export default {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>'],
  testMatch: ['**/*.test.ts'],
  moduleNameMapper: {
    '^@renkei/document-render$': '<rootDir>/../document-render/src/index.ts',
    '^@renkei/document-text$': '<rootDir>/../document-text/src/index.ts',
    '^@renkei/guards$': '<rootDir>/../guards/src/index.ts',
  },
  // The tests build their decks and documents with @renkei/document-render,
  // whose pptxgenjs and marked need transforming (see its own jest config).
  transformIgnorePatterns: ['/node_modules/(?!.*(pptxgenjs|marked))'],
  transform: {
    '^.+\\.(t|j)sx?$': [
      'ts-jest',
      {
        tsconfig: {
          esModuleInterop: true,
          allowJs: true,
        },
      },
    ],
  },
};
