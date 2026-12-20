import { stripAnsiCodes } from './stringUtils';

// Only a short, standalone refusal. Quoted examples, analysis and answers with
// follow-up steps must remain ordinary output. Never infer a policy category.
export function isStandaloneRefusal(response: string): boolean {
	if (response.length > 600) return false;
	const text = stripAnsiCodes(response).trim();
	if (/\b(?:mas|porém|but|however)\b/iu.test(text)) return false;
	const portuguese =
		/^(?:desculpe,? )?não (?:posso|consigo) (?:auxiliar|ajudar|atender|prosseguir) (?:com |a )?(?:esta solicitação|essa solicitação|este pedido|esse pedido|isso|sua solicitação|seu pedido)\b/iu;
	const english =
		/^(?:(?:i(?:'m| am) )?sorry,? )?i (?:cannot|can['’]t|am unable to) (?:assist|help|comply|proceed) with (?:this|that|your request)\b/iu;
	return /^[^.!?;\n]+[.!]?$/u.test(text) && (portuguese.test(text) || english.test(text));
}
