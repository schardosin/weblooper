import onnx, numpy as np, collections
from onnx import numpy_helper, helper
from pathlib import Path
P=str(Path(__file__).resolve().parents[3] / 'public/models/guitar-lead-rhythm/lead_rhythm_core.onnx')
m=onnx.load(P,load_external_data=False)
consts={}
for n in m.graph.node:
    if n.op_type=='Constant' and n.attribute[0].name=='value':
        consts[n.output[0]]=numpy_helper.to_array(n.attribute[0].t)
types=collections.Counter(str(consts[n.input[0]].dtype) for n in m.graph.node if n.op_type=='Cast' and n.input[0] in consts)
print('cast-of-constant input dtypes', types)
TO={1:np.float32,6:np.int32,7:np.int64,9:np.bool_,11:np.float64}
new=[]; folded=0
for n in m.graph.node:
    if n.op_type=='Cast' and n.input[0] in consts:
        to=onnx.helper.get_attribute_value(n.attribute[0])
        arr=consts[n.input[0]].astype(TO[to])
        new.append(helper.make_node('Constant',[],[n.output[0]],name=n.name+'_folded',value=numpy_helper.from_array(arr)))
        folded+=1
    else:
        new.append(n)
del m.graph.node[:]; m.graph.node.extend(new)
# drop now-unused constants
used={i for n in m.graph.node for i in n.input}|{o.name for o in m.graph.output}
keep=[n for n in m.graph.node if not (n.op_type=='Constant' and n.output[0] not in used)]
del m.graph.node[:]; m.graph.node.extend(keep)
print('folded',folded,'nodes',len(m.graph.node))
left=collections.Counter()
inf=onnx.shape_inference.infer_shapes(m,data_prop=True)
vt={v.name:v.type.tensor_type.elem_type for v in list(inf.graph.value_info)+list(inf.graph.input)}
for init in m.graph.initializer: vt[init.name]=init.data_type
for n in m.graph.node:
    if n.op_type=='Constant': vt[n.output[0]]=n.attribute[0].t.data_type
for n in m.graph.node:
    if n.op_type=='Cast': left[(vt.get(n.input[0]),onnx.helper.get_attribute_value(n.attribute[0]))]+=1
print('remaining casts (from,to)',left)
dbl=collections.Counter(n.op_type for n in m.graph.node for o in n.output if vt.get(o)==11)
print('double-typed outputs by op', dbl)
onnx.save(m,P)
