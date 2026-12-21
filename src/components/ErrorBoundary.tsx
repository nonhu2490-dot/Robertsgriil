import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'Ocorreu um erro inesperado.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary capturou erro:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0d0908] text-[#faf7f2] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#16100e] border border-[#312520] rounded-2xl p-8 text-center">
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#faf7f2]">
              Algo deu errado
            </h1>
            <p className="mt-3 text-sm text-[#a6998f] leading-relaxed">
              Não foi possível concluir esta ação agora. Tente recarregar a página.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Recarregar aplicativo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
