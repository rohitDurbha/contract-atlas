import json, onnx, numpy as np, sys
from onnx import helper, TensorProto, numpy_helper
out=sys.argv[1]
vocab=["[PAD]","[UNK]","[CLS]","[SEP]","data","engineer","python","react","frontend","pipelines","airflow","design","nurse","care","##s"]
D=4
rng=np.random.default_rng(7)
E=rng.normal(size=(len(vocab),D)).astype(np.float32)
nodes=[helper.make_node("Gather",["E","input_ids"],["H"],axis=0),
 helper.make_node("Cast",["attention_mask"],["mf"],to=TensorProto.FLOAT),
 helper.make_node("Unsqueeze",["mf","ax"],["m3"]),
 helper.make_node("Mul",["H","m3"],["Hm"]),
 helper.make_node("ReduceSum",["Hm","ax1"],["S"],keepdims=1),
 helper.make_node("Add",["H","S"],["last_hidden_state"])]
g=helper.make_graph(nodes,"tiny",[helper.make_tensor_value_info("input_ids",TensorProto.INT64,["b","s"]),helper.make_tensor_value_info("attention_mask",TensorProto.INT64,["b","s"]),helper.make_tensor_value_info("token_type_ids",TensorProto.INT64,["b","s"])],
 [helper.make_tensor_value_info("last_hidden_state",TensorProto.FLOAT,["b","s",D])],
 [numpy_helper.from_array(E,"E"),numpy_helper.from_array(np.array([2],dtype=np.int64),"ax"),numpy_helper.from_array(np.array([1],dtype=np.int64),"ax1")])
m=helper.make_model(g,opset_imports=[helper.make_opsetid("",13)]);m.ir_version=8
onnx.checker.check_model(m);onnx.save(m,out+"/model_optimized.onnx")
tok={"version":"1.0","truncation":None,"padding":None,"added_tokens":[{"id":i,"content":t,"single_word":False,"lstrip":False,"rstrip":False,"normalized":False,"special":True} for i,t in enumerate(vocab[:4])],
"normalizer":{"type":"BertNormalizer","clean_text":True,"handle_chinese_chars":True,"strip_accents":None,"lowercase":True},
"pre_tokenizer":{"type":"BertPreTokenizer"},
"post_processor":{"type":"TemplateProcessing","single":[{"SpecialToken":{"id":"[CLS]","type_id":0}},{"Sequence":{"id":"A","type_id":0}},{"SpecialToken":{"id":"[SEP]","type_id":0}}],"pair":[],"special_tokens":{"[CLS]":{"id":"[CLS]","ids":[2],"tokens":["[CLS]"]},"[SEP]":{"id":"[SEP]","ids":[3],"tokens":["[SEP]"]}}},
"decoder":{"type":"WordPiece","prefix":"##","cleanup":True},
"model":{"type":"WordPiece","unk_token":"[UNK]","continuing_subword_prefix":"##","max_input_chars_per_word":100,"vocab":{t:i for i,t in enumerate(vocab)}}}
json.dump(tok,open(out+"/tokenizer.json","w"))
json.dump({"do_lower_case":True,"model_max_length":512,"cls_token":"[CLS]","sep_token":"[SEP]","pad_token":"[PAD]","unk_token":"[UNK]","tokenizer_class":"BertTokenizer"},open(out+"/tokenizer_config.json","w"))
