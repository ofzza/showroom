// A custom showcase adapter whose default views name an excerpt, which only a marker's view= can
export default () => ({ defaultViews: ['source#setup', 'demo'], validate: () => ({ errors: [] }), build: async () => ({ reads: [] }) });
